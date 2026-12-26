import os
import json
import tempfile
from datetime import datetime
from typing import Optional
import pymysql
import geopandas as gpd
import networkx as nx
from shapely.geometry import Point, LineString, Polygon
from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.responses import FileResponse

app = FastAPI(title="ChapTech Python SIG & Optical Graph Engine", version="2.0.0")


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


def pick(row, keys, default=None):
    for k in keys:
        if k in row and row[k] is not None and str(row[k]).strip() not in ("", "nan", "None"):
            return row[k]
    return default


def safe_to_wgs84(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    if gdf.empty or gdf.geometry is None:
        return gdf
    try:
        if gdf.crs is not None:
            epsg = gdf.crs.to_epsg()
            if epsg != 4326:
                return gdf.to_crs(epsg=4326)
        else:
            # Détection auto si coordonnées Web Mercator (EPSG:3857) ou UTM 28N (EPSG:32628)
            bounds = gdf.total_bounds
            if abs(bounds[0]) > 180 or abs(bounds[1]) > 90:
                if abs(bounds[0]) > 1000000:
                    gdf = gdf.set_crs(epsg=3857, allow_override=True).to_crs(epsg=4326)
                else:
                    gdf = gdf.set_crs(epsg=32628, allow_override=True).to_crs(epsg=4326)
    except Exception:
        pass
    return gdf


def geom_to_coords(geom):
    if geom is None or geom.is_empty:
        return None
    gt = geom.geom_type
    if gt == "Point":
        return [round(float(geom.y), 7), round(float(geom.x), 7)]
    if gt == "LineString":
        return [[round(float(y), 7), round(float(x), 7)] for x, y, *_ in geom.coords]
    if gt == "MultiLineString":
        first = list(geom.geoms)[0] if len(geom.geoms) > 0 else None
        return [[round(float(y), 7), round(float(x), 7)] for x, y, *_ in first.coords] if first else None
    if gt in ("Polygon", "MultiPolygon"):
        poly = geom if gt == "Polygon" else list(geom.geoms)[0]
        return [[round(float(y), 7), round(float(x), 7)] for x, y, *_ in poly.exterior.coords]
    return None


def geom_centroid(geom):
    if geom is None or geom.is_empty:
        return None, None
    c = geom if geom.geom_type == "Point" else geom.centroid
    return round(float(c.y), 7), round(float(c.x), 7)


@app.get("/health")
def health():
    return {"status": "ok", "service": "chaptech-sig", "engine": "Python FastAPI + GeoPandas + NetworkX v2"}


@app.get("/sig/simuler-coupure")
def simuler_coupure(entreprise_id: int, code_cable: str):
    """
    Simulateur de Coupure Optique en 1 clic :
    Calcule tous les SPC, PBO, fibres impactées, ports OLT et brins libres de secours.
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
        return {
            "code_cable": code_cable,
            "nb_fibres_impactees": 0,
            "nb_spc_impactes": 0,
            "nb_pbo_impactes": 0,
            "estimation_abonnes_max": 0,
            "spc_impactes": [],
            "pbo_impactes": [],
            "olts_sources": [],
            "fibres_secours": [],
        }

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

    descendants = nx.descendants(G, code_cable) if code_cable in G else set()
    spc_set = sorted({r["objet_nom"] for r in direct_rows if r.get("objet_nom")} | {n for n in descendants if "SPC" in n.upper()})
    pbo_set = sorted({r["pbo_destination"] for r in direct_rows if r.get("pbo_destination") and "SPC" not in r["pbo_destination"].upper()} | {n for n in descendants if "SPC" not in n.upper() and "FO-" not in n.upper()})
    olts = sorted({f"{r.get('olt_name') or ''} C{r.get('olt_carte') or '?'}/P{r.get('olt_port') or '?'}" for r in direct_rows if r.get("olt_name")})

    # Brins en passage / en attente utilisables en secours sur le même SRO
    sro_ref = next((r.get("sro_code") for r in direct_rows if r.get("sro_code")), None)
    secours = []
    if sro_ref:
        for r in rows:
            if r.get("sro_code") == sro_ref and (r.get("cable_entrant") or "") != code_cable:
                act = (r.get("action") or "").lower()
                if "no cut" in act or "attente" in act:
                    secours.append(f"{r.get('objet_nom')} : {r.get('cable_entrant')} T{r.get('tube_entrant')}/F{r.get('fibre_entrant')}")
                    if len(secours) >= 8:
                        break

    return {
        "code_cable": code_cable,
        "nb_fibres_impactees": len(direct_rows),
        "nb_spc_impactes": len(spc_set),
        "nb_pbo_impactes": len(pbo_set),
        "estimation_abonnes_max": len(pbo_set) * 8,
        "spc_impactes": spc_set[:100],
        "pbo_impactes": pbo_set[:250],
        "olts_sources": olts[:20],
        "fibres_secours": secours,
    }


@app.post("/sig/import-gpkg")
async def import_gpkg_universal(
    entreprise_id: int = Form(...),
    ville_zone: str = Form("Matoto"),
    inclure_poteaux: bool = Form(False),
    fichier: UploadFile = File(...),
):
    """
    Importateur Python Universel QGIS (.gpkg) multi-villes (Matoto, Sonfonia, etc.).
    Reprojette automatiquement EPSG:3857 / 32628 / 4326 -> GPS exact (WGS84).
    """
    with tempfile.NamedTemporaryFile(delete=False, suffix=".gpkg") as tmp:
        tmp.write(await fichier.read())
        tmp_path = tmp.name

    stats = {
        "ville_zone": ville_zone,
        "cables": 0,
        "spc": 0,
        "pbo": 0,
        "zi": 0,
        "sro": 0,
        "poteaux": 0,
        "tables_traitees": [],
    }
    now = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    con = get_db()

    try:
        layers = gpd.list_layers(tmp_path)
        with con.cursor() as cur:
            # Enregistrer la ville dans ct_ftth_zones (type='nro')
            cur.execute(
                """
                INSERT INTO ct_ftth_zones (entreprise_id, ville_zone, type, code, nom, valide, source, created_at, updated_at)
                VALUES (%s, %s, 'nro', %s, %s, 1, 'import_gpkg_py', %s, %s)
                ON DUPLICATE KEY UPDATE nom=VALUES(nom), ville_zone=VALUES(ville_zone), updated_at=VALUES(updated_at)
                """,
                (entreprise_id, ville_zone, ville_zone.upper(), ville_zone, now, now),
            )

            for _, lrow in layers.iterrows():
                tname = str(lrow["name"])
                low = tname.lower()
                if low in ("buildings", "tracking") or low.startswith("gpkg_") or low.startswith("rtree_"):
                    continue

                is_cable = low.startswith("cable") or low == "transport"
                is_spc = low.startswith("spc")
                is_pbo = low.startswith("pbo")
                is_zi = low == "zi" or low.startswith("zi_")
                is_sro = low.startswith("sro") or low == "nro_sro"
                is_pole = inclure_poteaux and (low == "pole" or low.startswith("pole_") or low.startswith("pole ") or low.startswith("poteau"))

                if not (is_cable or is_spc or is_pbo or is_zi or is_sro or is_pole):
                    continue

                gdf = safe_to_wgs84(gpd.read_file(tmp_path, layer=tname))
                stats["tables_traitees"].append(tname)

                if is_cable:
                    rows_data = []
                    for _, r in gdf.iterrows():
                        code = str(pick(r, ["ID CABLE", "ID_CABLE", "Name", "name", "code"], "")).strip()
                        if not code:
                            continue
                        coords = geom_to_coords(r.geometry)
                        capa = int(float(pick(r, ["Capacité", "Capacite", "capacite"], 12) or 12))
                        long_m = round(float(pick(r, ["Longueur", "longueur", "length"], 0) or 0), 2)
                        func = str(pick(r, ["Fonction", "fonction"], "TRANSPORT" if low == "transport" else "DISTRIBUTION")).upper()
                        rows_data.append((
                            entreprise_id, ville_zone, code[:140],
                            str(pick(r, ["SRO", "SR0", "sro"], "") or "")[:80] or None,
                            str(pick(r, ["TRUNK", "trunk"], "") or "")[:60] or None,
                            func[:40], max(1, capa), long_m,
                            str(pick(r, ["Marqueur Debut", "Marqueur_Debut"], "") or "")[:60] or None,
                            str(pick(r, ["Marqueur Fin", "Marqueur_Fin"], "") or "")[:60] or None,
                            str(pick(r, ["Status", "Statut"], "Installé") or "Installé")[:40],
                            str(pick(r, ["Commentaires", "Comments", "Comments_Checks"], "") or "")[:1000] or None,
                            json.dumps(coords) if coords else None,
                            "import_gpkg_py", now, now,
                        ))
                    if rows_data:
                        cur.executemany(
                            """
                            INSERT INTO ct_ftth_cables
                            (entreprise_id, ville_zone, code_cable, sro_code, trunk, fonction, capacite, longueur_m,
                             marqueur_debut, marqueur_fin, statut, commentaires, geometrie_json, source, created_at, updated_at)
                            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                            ON DUPLICATE KEY UPDATE
                              ville_zone=VALUES(ville_zone), sro_code=VALUES(sro_code), trunk=VALUES(trunk),
                              fonction=VALUES(fonction), capacite=VALUES(capacite), longueur_m=VALUES(longueur_m),
                              statut=VALUES(statut), geometrie_json=VALUES(geometrie_json), updated_at=VALUES(updated_at)
                            """,
                            rows_data,
                        )
                        stats["cables"] += len(rows_data)

                elif is_spc or is_pbo or is_pole:
                    eq_type = "spc" if is_spc else ("poteau" if is_pole else "pbo")
                    rows_data = []
                    v_pref = "".join(ch for ch in ville_zone.upper() if ch.isalnum())[:3] or "VIL"
                    l_pref = "".join(ch for ch in tname.upper() if ch.isalnum())[-3:] or "POL"
                    for idx, r in gdf.iterrows():
                        code = str(pick(r, ["Name", "Nom", "name", "ID", "id", "fid"], "")).strip()
                        if not code:
                            continue
                        if is_pole:
                            try:
                                num_id = int(float(code))
                                code = f"PT-{v_pref}-{l_pref}-{num_id}"
                            except Exception:
                                pass
                        lat, lng = geom_centroid(r.geometry)
                        if lat is None or lng is None:
                            lat_v = pick(r, ["Latitude", "latitude", "Y"])
                            lng_v = pick(r, ["Longitude", "longitude", "X"])
                            lat = float(lat_v) if lat_v is not None else None
                            lng = float(lng_v) if lng_v is not None else None
                        if is_pole and (lat is None or lng is None or not (-90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0)):
                            continue

                        raw_t = str(pick(r, ["TYPE", "Type", "type"], eq_type)).lower()
                        final_type = "pbi" if (is_pbo and raw_t == "pbi") else eq_type
                        capa = int(float(pick(r, ["Capacité", "Capacite", "capacite"], 16 if is_pbo else (144 if is_spc else 0)) or 0))
                        ports_tot = capa if (is_pbo and capa in (4, 8, 12, 16, 24)) else (8 if is_pbo else 0)
                        attrs = {}
                        if is_pole:
                            def _sv(val):
                                if val is None:
                                    return None
                                s = str(val).strip()
                                if s in ("", "nan", "None", "NaN"):
                                    return None
                                try:
                                    return round(float(val), 2)
                                except Exception:
                                    return s
                            attrs = {
                                "utilisation": _sv(pick(r, ["Utilisatio", "Utilisation"])),
                                "materiaux": _sv(pick(r, ["Materiaux"])),
                                "hauteur_poteau": _sv(pick(r, ["Hauteur_Po", "Hauteur_Poteaux"])),
                                "hauteur_electrique": _sv(pick(r, ["Hauteur_El", "Hauteur_Electrique"])),
                                "hauteur_telecom": _sv(pick(r, ["Hauteur_Te", "Hauteur_Telecom"])),
                            }
                        rows_data.append((
                            entreprise_id, ville_zone, final_type, code[:140],
                            str(pick(r, ["SRO", "SR0", "sro"], "") or "")[:80] or None,
                            str(pick(r, ["TRUNK", "Trunk", "trunk"], "") or "")[:60] or None,
                            capa, ports_tot,
                            str(pick(r, ["Cable", "cable"], "") or "")[:140] or None,
                            str(pick(r, ["Fibre", "fibre"], "") or "")[:60] or None,
                            str(pick(r, ["Pole_id", "pole_id", "Support_ID"], code if is_pole else "") or "")[:100] or None,
                            lat, lng,
                            str(pick(r, ["Status", "Statut", "Etat_Potea", "Etat_Poteau"], "Installé") or "Installé")[:40],
                            json.dumps(attrs), "import_gpkg_py", now, now,
                        ))
                    if rows_data:
                        for i in range(0, len(rows_data), 500):
                            cur.executemany(
                                """
                                INSERT INTO ct_ftth_equipements
                                (entreprise_id, ville_zone, type, code, sro_code, trunk, capacite, ports_total,
                                 cable_code, fibre_range, pole_id, latitude, longitude, statut, attributes_json, source, created_at, updated_at)
                                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                                ON DUPLICATE KEY UPDATE
                                  ville_zone=VALUES(ville_zone), sro_code=VALUES(sro_code), trunk=VALUES(trunk),
                                  capacite=VALUES(capacite), ports_total=VALUES(ports_total), cable_code=VALUES(cable_code),
                                  fibre_range=VALUES(fibre_range), latitude=VALUES(latitude), longitude=VALUES(longitude),
                                  statut=VALUES(statut), attributes_json=VALUES(attributes_json), updated_at=VALUES(updated_at)
                                """,
                                rows_data[i:i + 500],
                            )
                        if is_spc:
                            stats["spc"] += len(rows_data)
                        elif is_pbo:
                            stats["pbo"] += len(rows_data)
                        else:
                            stats["poteaux"] += len(rows_data)

                elif is_zi or is_sro:
                    ztype = "zi" if is_zi else "sro"
                    rows_data = []
                    for idx, r in gdf.iterrows():
                        code = str(pick(r, ["Name", "SRO", "Code", "id", "fid"], f"{ztype.upper()}-{idx+1}")).strip()
                        lat, lng = geom_centroid(r.geometry)
                        coords = geom_to_coords(r.geometry)
                        nb_el = int(float(pick(r, ["Nb-EL-zone", "Nb_EL_zone"], 0) or 0))
                        rows_data.append((
                            entreprise_id, ville_zone, ztype, f"{ville_zone[:3].upper()}-{code}"[:120] if is_zi else code[:120],
                            code[:180], str(pick(r, ["SRO", "SR0"], "") or "")[:120] or None,
                            nb_el, 1, lat, lng, json.dumps(coords) if coords else None, "import_gpkg_py", now, now,
                        ))
                    if rows_data:
                        cur.executemany(
                            """
                            INSERT INTO ct_ftth_zones
                            (entreprise_id, ville_zone, type, code, nom, parent_code, nb_el_zone, valide, latitude, longitude, geometrie_json, source, created_at, updated_at)
                            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                            ON DUPLICATE KEY UPDATE
                              ville_zone=VALUES(ville_zone), nb_el_zone=VALUES(nb_el_zone),
                              latitude=VALUES(latitude), longitude=VALUES(longitude), geometrie_json=VALUES(geometrie_json), updated_at=VALUES(updated_at)
                            """,
                            rows_data,
                        )
                        if is_zi:
                            stats["zi"] += len(rows_data)
                        else:
                            stats["sro"] += len(rows_data)

        return {"message": f"Import Python QGIS terminé pour {ville_zone}.", "stats": stats}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    finally:
        con.close()
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


@app.get("/sig/export-gpkg")
def export_gpkg(entreprise_id: int, ville_zone: Optional[str] = None):
    """Exporte un vrai fichier QGIS (.gpkg) à jour avec les Câbles, SPC, PBO et Joints vivants."""
    con = get_db()
    out_path = tempfile.mktemp(suffix=".gpkg")
    try:
        with con.cursor() as cur:
            vf = " AND ville_zone = %s" if ville_zone else ""
            params = (entreprise_id, ville_zone) if ville_zone else (entreprise_id,)

            cur.execute(f"SELECT code_cable, sro_code, trunk, fonction, capacite, longueur_m, statut, nb_joints, nb_pannes, geometrie_json FROM ct_ftth_cables WHERE entreprise_id=%s{vf}", params)
            cables = cur.fetchall()
            c_rows, c_geoms = [], []
            for c in cables:
                try:
                    pts = json.loads(c["geometrie_json"]) if c["geometrie_json"] else None
                    if isinstance(pts, list) and len(pts) >= 2:
                        c_geoms.append(LineString([(p[1], p[0]) for p in pts]))
                        c_rows.append({k: v for k, v in c.items() if k != "geometrie_json"})
                except Exception:
                    pass
            if c_rows:
                gpd.GeoDataFrame(c_rows, geometry=c_geoms, crs="EPSG:4326").to_file(out_path, layer="Cables", driver="GPKG")

            cur.execute(f"SELECT type, code, sro_code, trunk, capacite, ports_total, ports_utilises, cable_code, fibre_range, pole_id, statut, latitude, longitude FROM ct_ftth_equipements WHERE entreprise_id=%s AND type IN ('spc','pbo','pbi'){vf}", params)
            eqs = cur.fetchall()
            e_rows, e_geoms = [], []
            for e in eqs:
                if e["latitude"] and e["longitude"]:
                    e_geoms.append(Point(float(e["longitude"]), float(e["latitude"])))
                    e_rows.append(e)
            if e_rows:
                gpd.GeoDataFrame(e_rows, geometry=e_geoms, crs="EPSG:4326").to_file(out_path, layer="Equipements_SPC_PBO", driver="GPKG")

            cur.execute("SELECT code_joint, code_cable, marqueur_cable, longueur_remplacee_m, cause, garantie_jusqu_au, latitude, longitude FROM ct_ftth_joints WHERE entreprise_id=%s", (entreprise_id,))
            joints = cur.fetchall()
            j_rows, j_geoms = [], []
            for j in joints:
                if j["latitude"] and j["longitude"]:
                    j_geoms.append(Point(float(j["longitude"]), float(j["latitude"])))
                    j_rows.append(j)
            if j_rows:
                gpd.GeoDataFrame(j_rows, geometry=j_geoms, crs="EPSG:4326").to_file(out_path, layer="Joints_Reparation", driver="GPKG")

        fname = f"ChapTech_GFO_{ville_zone or 'Complet'}.gpkg"
        return FileResponse(out_path, media_type="application/geopackage+sqlite3", filename=fname)
    finally:
        con.close()
