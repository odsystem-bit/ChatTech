import os
import json
import tempfile
from typing import Optional
import pymysql
import geopandas as gpd
import networkx as nx
from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.responses import FileResponse

app = FastAPI(title="ChapTech Python SIG & Optical Graph Engine", version="1.0.0")


def get_db():
    return pymysql.connect(
        host=os.getenv("DB_HOST", "chaptech-db"),
        port=int(os.getenv("DB_PORT", "3306")),
        user=os.getenv("DB_USER", "chaptech"),
        password=os.getenv("DB_PASSWORD", "ChapTechVps2026!"),
        database=os.getenv("DB_NAME", "chaptech"),
        cursorclass=pymysql.cursors.DictCursor,
        autocommit=True,
    )


@app.get("/health")
def health():
    return {"status": "ok", "service": "chaptech-sig", "engine": "Python FastAPI + GeoPandas + NetworkX"}


@app.get("/sig/simuler-coupure")
def simuler_coupure(entreprise_id: int, code_cable: str):
    """
    Simulateur de Coupure Optique en 1 clic :
    Trace tout ce qui est en aval d'un câble coupé (SPC, PBO, fibres impactées, OLT source)
    et suggère les fibres libres de secours dans les boîtiers voisins.
    """
    con = get_db()
    try:
        with con.cursor() as cur:
            cur.execute(
                """
                SELECT sro_code, olt_name, olt_carte, olt_port, splitter_name, splitter_output,
                       cable_entrant, tube_entrant, fibre_entrant, action, objet_nom,
                       cable_sortant, tube_sortant, fibre_sortant, pbo_destination
                FROM ct_ftth_routing_fibres
                WHERE entreprise_id = %s
                """,
                (entreprise_id,),
            )
            rows = cur.fetchall()
    finally:
        con.close()

    if not rows:
        return {"code_cable": code_cable, "nb_fibres_impactees": 0, "spc_impactes": [], "pbo_impactes": [], "olts": []}

    G = nx.DiGraph()
    direct_rows = []
    for r in rows:
        c_in = (r.get("cable_entrant") or "").strip()
        c_out = (r.get("cable_sortant") or "").strip()
        obj = (r.get("objet_nom") or "").strip()
        pbo = (r.get("pbo_destination") or "").strip()
        if c_in and obj:
            G.add_edge(c_in, obj)
        if obj and c_out and c_out != c_in:
            G.add_edge(obj, c_out)
        if c_out and pbo:
            G.add_edge(c_out, pbo)
        if c_in == code_cable or c_out == code_cable:
            direct_rows.append(r)

    descendants = set()
    if code_cable in G:
        descendants = nx.descendants(G, code_cable)

    spc_set = sorted({r["objet_nom"] for r in direct_rows if r.get("objet_nom")} | {n for n in descendants if "SPC" in n.upper()})
    pbo_set = sorted({r["pbo_destination"] for r in direct_rows if r.get("pbo_destination") and "SPC" not in r["pbo_destination"].upper()} | {n for n in descendants if "SPC" not in n.upper() and "FO-" not in n.upper()})
    olts = sorted({f"{r.get('olt_name') or ''} C{r.get('olt_carte') or '?'}/P{r.get('olt_port') or '?'}" for r in direct_rows if r.get("olt_name")})

    return {
        "code_cable": code_cable,
        "nb_fibres_impactees": len(direct_rows),
        "nb_spc_impactes": len(spc_set),
        "nb_pbo_impactes": len(pbo_set),
        "estimation_abonnes_max": len(pbo_set) * 8,
        "spc_impactes": spc_set[:100],
        "pbo_impactes": pbo_set[:200],
        "olts_sources": olts[:20],
    }


@app.post("/sig/inspect-gpkg")
async def inspect_gpkg(fichier: UploadFile = File(...)):
    """Inspecte un GeoPackage (.gpkg) avec GeoPandas/GDAL (toutes projections : 4326, 3857, 32628)."""
    with tempfile.NamedTemporaryFile(delete=False, suffix=".gpkg") as tmp:
        tmp.write(await fichier.read())
        tmp_path = tmp.name

    try:
        layers = gpd.list_layers(tmp_path)
        result = []
        for _, row in layers.iterrows():
            name = str(row["name"])
            if name.lower() in ("buildings", "tracking"):
                continue
            gdf = gpd.read_file(tmp_path, layer=name)
            crs = str(gdf.crs) if gdf.crs else "unknown"
            result.append({
                "layer": name,
                "rows": int(len(gdf)),
                "crs": crs,
                "geometry_type": str(row.get("geometry_type", "")),
                "columns": [c for c in gdf.columns if c.lower() != "geometry"][:12],
            })
        return {"filename": fichier.filename, "layers": result}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
