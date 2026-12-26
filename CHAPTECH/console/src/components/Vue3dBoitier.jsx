import { useEffect, useRef, useState } from 'react';

const COULEURS = [
  { id: 1, nom: 'Bleu', hex: 0x2563EB, css: '#2563EB', fg: '#fff' },
  { id: 2, nom: 'Orange', hex: 0xF97316, css: '#F97316', fg: '#fff' },
  { id: 3, nom: 'Vert', hex: 0x16A34A, css: '#16A34A', fg: '#fff' },
  { id: 4, nom: 'Marron', hex: 0x92400E, css: '#92400E', fg: '#fff' },
  { id: 5, nom: 'Gris', hex: 0x64748B, css: '#64748B', fg: '#fff' },
  { id: 6, nom: 'Blanc', hex: 0xF8FAFC, css: '#F8FAFC', fg: '#0F172A' },
  { id: 7, nom: 'Rouge', hex: 0xDC2626, css: '#DC2626', fg: '#fff' },
  { id: 8, nom: 'Noir', hex: 0x1E293B, css: '#0F172A', fg: '#fff' },
  { id: 9, nom: 'Jaune', hex: 0xEAB308, css: '#EAB308', fg: '#0F172A' },
  { id: 10, nom: 'Violet', hex: 0x9333EA, css: '#9333EA', fg: '#fff' },
  { id: 11, nom: 'Rose', hex: 0xEC4899, css: '#EC4899', fg: '#fff' },
  { id: 12, nom: 'Turquoise', hex: 0x06B6D4, css: '#06B6D4', fg: '#0F172A' },
];

/**
 * Visionneuse 3D interactive (Three.js) reliée aux VRAIES données FTTH de la base :
 * - Si l'équipement est un SPC : Poteau + Câbles + Boîtier noir ouvrable + 12 Tubes + 12 Brins réels
 * - Si l'équipement est un PBO/PBI : Boîtier PBO porte ouvrable sur charnière + 8 ports Vert/Rouge réels
 */
export default function Vue3dBoitier({ planData, onUtiliserBrin, onCreerTicket, onMajPortsPbo }) {
  const equipement = planData?.equipement || null;
  const routing = Array.isArray(planData?.routing) ? planData.routing : [];
  const estPbo = equipement?.type === 'pbo' || equipement?.type === 'pbi';

  const [ouvert, setOuvert] = useState(true);
  const [tubeActif, setTubeActif] = useState(1);
  const [fibreActive, setFibreActive] = useState(1);
  const [portActif, setPortActif] = useState(1);

  const mountRef = useRef(null);
  const stateRef = useRef({ ouvert: true, tubeActif: 1, fibreActive: 1, portActif: 1 });

  useEffect(() => {
    stateRef.current = { ouvert, tubeActif, fibreActive, portActif };
  }, [ouvert, tubeActif, fibreActive, portActif]);

  // Construire la liste des 12 fibres du tube actif depuis les VRAIES données routing
  const fibresDuTube = [];
  for (let pos = 1; pos <= 12; pos++) {
    const numGlobal = (tubeActif - 1) * 12 + pos;
    const match = routing.find(
      (r) =>
        (Number(r.tube_entrant) === tubeActif && ((Number(r.fibre_entrant) - 1) % 12) + 1 === pos) ||
        Number(r.fibre_entrant) === numGlobal
    );
    let statut = 'libre';
    let dest = 'Fil LIBRE : disponible pour un joint ou un dépannage';
    if (match) {
      const act = String(match.action || '').toLowerCase();
      if (act.includes('joint')) {
        statut = 'joint';
        dest = `Utilisé en JOINT -> ${match.cable_sortant || ''} (${match.pbo_destination || '-'})`;
      } else if (act.includes('no cut')) {
        statut = 'nocut';
        dest = `Passe tout droit sur ${match.cable_sortant || match.cable_entrant || 'le câble principal'}`;
      } else if (act.includes('attente')) {
        statut = 'libre';
        dest = 'Fil en attente / libre';
      } else {
        statut = 'splice';
        dest = `Soudé vers ${match.pbo_destination || match.cable_sortant || 'Distribution'} (${match.cable_sortant || '-'})`;
      }
    }
    fibresDuTube.push({
      num: numGlobal,
      tube: tubeActif,
      pos,
      statut,
      dest,
      raw: match || null,
    });
  }

  const fibreSel = fibresDuTube.find((f) => f.num === fibreActive) || fibresDuTube[0];
  const portsTotal = Math.max(4, Number(equipement?.ports_total) || 8);
  const portsUtilises = Math.min(portsTotal, Number(equipement?.ports_utilises) || 0);

  useEffect(() => {
    const el = mountRef.current;
    const THREE = window.THREE;
    if (!el || !THREE) return;

    const width = el.clientWidth || 720;
    const height = el.clientHeight || 440;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1220);

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    camera.position.set(estPbo ? 0 : 0.9, estPbo ? 2.4 : 2.5, estPbo ? 4.3 : 3.2);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    const controls = THREE.OrbitControls ? new THREE.OrbitControls(camera, renderer.domElement) : null;
    if (controls) {
      controls.enableDamping = true;
      controls.target.set(estPbo ? 0 : 0.35, estPbo ? 2.1 : 2.35, 0);
    }

    scene.add(new THREE.AmbientLight(0xdbeafe, 0.8));
    const sun = new THREE.DirectionalLight(0xffffff, 1.05);
    sun.position.set(6, 10, 7);
    scene.add(sun);
    const rim = new THREE.DirectionalLight(0x38bdf8, 0.6);
    rim.position.set(-6, 4, -5);
    scene.add(rim);

    scene.add(new THREE.GridHelper(20, 20, 0x1e3a5f, 0x132036));

    const metalMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.75, roughness: 0.25 });
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.85 });

    let domeGroup = null;
    let domeMat = null;
    let trayGroup = null;
    let pboDoorPivot = null;
    let clickableMeshes = [];

    if (!estPbo) {
      // === SCÈNE SPC / JOINT 144FO SUR POTEAU ===
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 7.2, 20), concreteMat);
      pole.position.set(-1.1, 3.6, 0);
      scene.add(pole);

      const bracket = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.12, 0.14), metalMat);
      bracket.position.set(-0.35, 2.3, 0);
      scene.add(bracket);

      const addCable = (pts, color, r) => {
        const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
        scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 28, r, 8, false), new THREE.MeshStandardMaterial({ color })));
      };
      addCable([[-4.5, 4.4, 0], [-1.1, 4.3, 0], [-0.5, 2.4, 0.1], [0.25, 0.85, 0.1], [0.4, 1.35, 0.05]], 0x0284c7, 0.055);
      addCable([[0.55, 1.35, -0.05], [0.65, 0.85, -0.15], [3.5, 4.3, -0.4]], 0x10b981, 0.038);

      const jointBox = new THREE.Group();
      jointBox.position.set(0.45, 2.3, 0);
      scene.add(jointBox);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.35, 32), new THREE.MeshStandardMaterial({ color: 0x111827 }));
      base.position.y = -0.95;
      jointBox.add(base);

      domeMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.35, transparent: true, opacity: 1 });
      domeGroup = new THREE.Group();
      const dBody = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 2.0, 32), domeMat);
      dBody.position.y = 0.2;
      dBody.userData = { toggle: true };
      domeGroup.add(dBody);
      const dCap = new THREE.Mesh(new THREE.SphereGeometry(0.68, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
      dCap.position.y = 1.2;
      dCap.userData = { toggle: true };
      domeGroup.add(dCap);
      const dBand = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.18, 32), new THREE.MeshStandardMaterial({ color: 0xf97316 }));
      dBand.position.y = 0.55;
      dBand.userData = { toggle: true };
      domeGroup.add(dBand);
      jointBox.add(domeGroup);
      clickableMeshes.push(dBody, dCap, dBand);

      trayGroup = new THREE.Group();
      trayGroup.position.set(0.05, 0.1, 0);
      jointBox.add(trayGroup);
      trayGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.55, 0.08), new THREE.MeshStandardMaterial({ color: 0x1e293b })));

      fibresDuTube.forEach((f, idx) => {
        const c = COULEURS[f.pos - 1];
        const y = 0.62 - idx * 0.112;
        const sel = f.num === fibreActive;
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-0.38, y - 0.1, 0.07),
          new THREE.Vector3(-0.18, y, 0.09),
          new THREE.Vector3(0.0, y, 0.12),
          new THREE.Vector3(0.18, y, 0.09),
          new THREE.Vector3(0.38, f.statut === 'libre' ? y : y + 0.05, 0.07),
        ]);
        const strand = new THREE.Mesh(
          new THREE.TubeGeometry(curve, 18, sel ? 0.025 : 0.015, 8, false),
          new THREE.MeshStandardMaterial({ color: c.hex, emissive: sel ? c.hex : 0x000000, emissiveIntensity: sel ? 0.8 : 0 })
        );
        strand.userData = { fibreNum: f.num };
        trayGroup.add(strand);
        clickableMeshes.push(strand);

        const slCol = f.statut === 'splice' ? 0x10b981 : f.statut === 'nocut' ? 0x64748b : f.statut === 'joint' ? 0xf97316 : 0xf59e0b;
        const sleeve = new THREE.Mesh(
          new THREE.CylinderGeometry(sel ? 0.032 : 0.022, sel ? 0.032 : 0.022, 0.16, 10),
          new THREE.MeshStandardMaterial({ color: slCol, emissive: sel ? slCol : 0x000000, emissiveIntensity: sel ? 0.6 : 0.15 })
        );
        sleeve.rotation.z = Math.PI / 2;
        sleeve.position.set(0, y, 0.12);
        sleeve.userData = { fibreNum: f.num };
        trayGroup.add(sleeve);
        clickableMeshes.push(sleeve);
      });
    } else {
      // === SCÈNE PBO (PORTS ABONNÉS OUVRABLE SUR CHARNIÈRE) ===
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.2, 0.55), new THREE.MeshStandardMaterial({ color: 0x334155 }));
      body.position.set(0, 2.1, 0);
      scene.add(body);

      pboDoorPivot = new THREE.Group();
      pboDoorPivot.position.set(-0.8, 2.1, 0.28);
      scene.add(pboDoorPivot);
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.2, 0.08), new THREE.MeshStandardMaterial({ color: 0x1e293b }));
      door.position.set(0.8, 0, 0.04);
      door.userData = { toggle: true };
      pboDoorPivot.add(door);
      clickableMeshes.push(door);

      for (let i = 0; i < portsTotal; i++) {
        const pNum = i + 1;
        const occupe = pNum <= portsUtilises;
        const col = i % 2;
        const row = Math.floor(i / 2);
        const x = col === 0 ? -0.35 : 0.35;
        const y = 2.75 - row * 0.42;
        const sel = pNum === portActif;
        const pCol = occupe ? 0xdc2626 : 0x10b981;
        const m = new THREE.Mesh(
          new THREE.BoxGeometry(0.45, 0.26, 0.18),
          new THREE.MeshStandardMaterial({ color: pCol, emissive: sel ? pCol : 0x000000, emissiveIntensity: sel ? 0.75 : 0.15 })
        );
        m.position.set(x, y, 0.26);
        m.userData = { pboPort: pNum };
        scene.add(m);
        clickableMeshes.push(m);
      }
    }

    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    let down = { x: 0, y: 0 };

    const onDown = (e) => { down = { x: e.clientX, y: e.clientY }; };
    const onUp = (e) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      const hits = raycaster.intersectObjects(clickableMeshes);
      if (hits.length > 0) {
        const d = hits[0].object.userData;
        if (d.fibreNum) setFibreActive(d.fibreNum);
        else if (d.pboPort) setPortActif(d.pboPort);
        else if (d.toggle) setOuvert((v) => !v);
      }
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const st = stateRef.current;
      if (domeGroup && domeMat && trayGroup) {
        domeGroup.position.y += ((st.ouvert ? 2.6 : 0) - domeGroup.position.y) * 0.1;
        domeMat.opacity += ((st.ouvert ? 0.15 : 1.0) - domeMat.opacity) * 0.1;
        trayGroup.position.z += ((st.ouvert ? 0.28 : 0) - trayGroup.position.z) * 0.1;
      }
      if (pboDoorPivot) {
        pboDoorPivot.rotation.y += ((st.ouvert ? -2.05 : 0) - pboDoorPivot.rotation.y) * 0.1;
      }
      if (controls) controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      renderer.dispose();
    };
  }, [equipement?.code, estPbo, tubeActif, fibreActive, portActif, portsUtilises, routing.length]);

  const ct = COULEURS[(tubeActif - 1) % 12];
  const cf = COULEURS[((fibreSel?.pos || 1) - 1) % 12];

  return (
    <div className="bg-[#0b1220] text-white rounded-2xl border border-slate-700 overflow-hidden shadow-lg">
      {/* Barre supérieure */}
      <div className="px-4 py-3 bg-[#142D4E] border-b border-slate-700 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-extrabold">
            Vue 3D Interactive : {planData?.code || equipement?.code || 'Boîtier'}
          </div>
          <div className="text-xs text-sky-200">
            {estPbo
              ? `PBO ${portsUtilises}/${portsTotal} ports occupés | Poteau : ${equipement?.pole_id || '-'}`
              : `Boîtier SPC ${equipement?.capacite || 144}FO | Poteau : ${equipement?.pole_id || '-'} | ${routing.length} fibres réelles`}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setOuvert((v) => !v)}
            className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white text-xs font-bold hover:bg-[#0369A1]"
          >
            {ouvert ? 'Fermer le boîtier 3D' : 'Ouvrir le boîtier 3D'}
          </button>
          {onCreerTicket && (
            <button
              type="button"
              onClick={() => onCreerTicket(equipement)}
              className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold hover:bg-rose-700"
            >
              Signaler panne
            </button>
          )}
        </div>
      </div>

      {/* Corps 3D + Sélecteur de Tubes */}
      <div className="grid grid-cols-1 lg:grid-cols-4">
        {!estPbo && (
          <div className="p-3 bg-slate-900/90 border-b lg:border-b-0 lg:border-r border-slate-800 max-h-[440px] overflow-y-auto space-y-1.5">
            <div className="text-[11px] font-bold uppercase text-sky-400 mb-2">12 Tubes (Cliquer)</div>
            {COULEURS.map((c) => {
              const start = (c.id - 1) * 12 + 1;
              const end = c.id * 12;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setTubeActif(c.id);
                    setFibreActive(start);
                    setOuvert(true);
                  }}
                  className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs border transition ${
                    tubeActif === c.id ? 'bg-[#142D4E] border-sky-400 text-white' : 'bg-slate-800/70 border-transparent text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <span className="w-3.5 h-3.5 rounded border border-white/40 shrink-0" style={{ backgroundColor: c.css }} />
                  <div>
                    <div className="font-bold">Tube {c.id} ({c.nom})</div>
                    <div className="text-[10px] text-slate-400">Fils {start} à {end}</div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        <div className={estPbo ? 'lg:col-span-4 relative' : 'lg:col-span-3 relative'}>
          <div ref={mountRef} style={{ height: '440px', width: '100%' }} />
          <div className="absolute top-3 right-3 bg-slate-900/85 border border-slate-700 rounded-lg px-3 py-2 text-[11px] space-y-1 pointer-events-none">
            {estPbo ? (
              <>
                <div className="font-bold text-sky-400">Ports PBO</div>
                <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Vert : Port libre</div>
                <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-rose-600" /> Rouge : Client branché</div>
              </>
            ) : (
              <>
                <div className="font-bold text-sky-400">Soudures dans le joint</div>
                <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Vert : Soudé vers PBO</div>
                <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-slate-500" /> Gris : Passe tout droit</div>
                <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Jaune : Fil libre</div>
                <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-orange-500" /> Orange : Utilisé en Joint</div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Pied d'action clair */}
      <div className="px-4 py-3 bg-[#142D4E] border-t border-slate-700 flex flex-wrap items-center justify-between gap-3">
        {estPbo ? (
          <>
            <div className="text-xs">
              <div className="font-extrabold text-sm">
                Port {portActif} : {portActif <= portsUtilises ? 'OCCUPÉ (Client actif)' : 'LIBRE'}
              </div>
              <div className="text-sky-200">{portsTotal - portsUtilises} port(s) encore disponible(s) sur {portsTotal}</div>
            </div>
            {onMajPortsPbo && equipement?.id && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onMajPortsPbo(equipement, Math.min(portsTotal, portsUtilises + 1))}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
                >
                  + Brancher 1 client
                </button>
                <button
                  type="button"
                  onClick={() => onMajPortsPbo(equipement, Math.max(0, portsUtilises - 1))}
                  className="px-3 py-1.5 rounded-lg bg-slate-700 text-white text-xs font-bold hover:bg-slate-600"
                >
                  - Libérer 1 port
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="text-xs space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2 py-0.5 rounded font-bold border border-white/30" style={{ backgroundColor: ct.css, color: ct.fg }}>
                  Tube {tubeActif} ({ct.nom})
                </span>
                <span className="px-2 py-0.5 rounded font-bold border border-white/30" style={{ backgroundColor: cf.css, color: cf.fg }}>
                  Fil F{fibreSel?.num} ({cf.nom})
                </span>
              </div>
              <div className="text-sm font-bold text-white">{fibreSel?.dest}</div>
            </div>
            {onUtiliserBrin && (
              <button
                type="button"
                onClick={() => onUtiliserBrin(fibreSel)}
                className="px-3.5 py-2 rounded-lg bg-orange-600 text-white text-xs font-bold hover:bg-orange-700"
              >
                Utiliser ce fil dans un joint
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
