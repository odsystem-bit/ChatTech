import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const EIA_HEX = [
  '#2563EB', '#F97316', '#16A34A', '#92400E', '#64748B', '#F8FAFC',
  '#DC2626', '#0F172A', '#EAB308', '#9333EA', '#EC4899', '#06B6D4',
];

const CAMERA_PRESETS = {
  spc: { pos: [0.36, 0.34, 0.42], target: [0.0, 0.05, 0.0] },
  joint: { pos: [0.36, 0.34, 0.42], target: [0.0, 0.05, 0.0] },
  pbo: { pos: [0.24, 0.28, 0.48], target: [-0.02, 0.21, 0.0] },
  cable: { pos: [0.28, 0.20, 0.38], target: [0.02, 0.085, 0.0] },
  poteau: { pos: [0.52, 0.56, 0.96], target: [0.0, 0.48, 0.0] },
};

const MODEL_URLS = {
  spc: '/models/telecom/spc_interactive.glb',
  joint: '/models/telecom/spc_interactive.glb',
  pbo: '/models/telecom/pbo_interactive.glb',
  cable: '/models/telecom/cable_cutaway.glb',
  poteau: '/models/telecom/pole_assembly.glb',
};

function parseMeshMeta(name) {
  if (!name) return null;
  const mPort = name.match(/^(SC_APC_Adapter|SC_Plug|SC_Boot|Subscriber_Drop|Ferrule|Port_LED)_P(\d+)/);
  if (mPort) return { kind: 'pbo_port', part: mPort[1], port: Number(mPort[2]) };
  if (/^(PBO_Front_Door|Door_Badge_Plate|Laser_Triangle_Plate)/.test(name)) {
    return { kind: 'toggle_door', label: 'Porte du boîtier PBO (cliquer pour ouvrir / fermer)' };
  }
  if (/^(SPC_Upper_Lid|SPC_Lid_Flange|Lid_Rib|Lid_Badge_Plate)/.test(name)) {
    return { kind: 'toggle_lid', label: 'Couvercle IP68 (cliquer pour ouvrir / fermer)' };
  }
  const mFib = name.match(/^(Fiber_In|Fiber_Out|Smouv_Sleeve|Smouv_Pin)_F(\d+)/);
  if (mFib) return { kind: 'spc_fiber', pos: Number(mFib[2]) };
  const mCas = name.match(/^(Cassette_T|Cassette_Tab_T)(\d+)/);
  if (mCas) return { kind: 'spc_cassette', tube: Number(mCas[2]) };
  if (/^(Cable_Ext_|Gland_)/.test(name)) {
    return { kind: 'spc_cable', label: name.replace(/^(Cable_Ext_|Gland_(Hex|Dome|Boot)_)/, 'Câble ') };
  }
  const mTube = name.match(/^(Loose_Buffer_Tube_T|Optical_Fiber_T)(\d+)/);
  if (mTube) return { kind: 'cable_tube', tube: Number(mTube[2]) };
  if (name.startsWith('Step1_')) return { kind: 'cable_layer', label: 'Gaine extérieure PEHD étanche' };
  if (name.startsWith('Step2_Armor') || name.startsWith('Armor_')) return { kind: 'cable_layer', label: 'Armure acier annelée anti-rongeurs' };
  if (name.startsWith('Kevlar_')) return { kind: 'cable_layer', label: 'Mèches aramide Kevlar (traction)' };
  if (name.startsWith('Step3_Central_FRP')) return { kind: 'cable_layer', label: 'Porteur central diélectrique FRP' };
  if (name.startsWith('Pole_Mounted_PBO') || name.startsWith('PBO_Door_Latch')) {
    return { kind: 'pole_box', label: 'Boîtier PBO fixé sur ce poteau (cliquer pour ouvrir)' };
  }
  if (name.startsWith('ADSS_Fiber_Span') || name.startsWith('Fiber_Slack_Coil') || name.startsWith('Feeder_Downlead')) {
    return { kind: 'pole_cable', label: 'Câble fibre optique ADSS et lovage de réserve' };
  }
  if (name.startsWith('MT_Galv_Crossarm') || name.startsWith('Porcelain_') || name.startsWith('Phase_Wire')) {
    return { kind: 'pole_elec', label: 'Armement électrique supérieur (MT / BT)' };
  }
  return null;
}

function getPortStatus(p, portsUtilises, portsEtatMap) {
  if (portsEtatMap && Object.keys(portsEtatMap).length > 0) {
    const info = portsEtatMap[String(p)];
    if (info?.etat === 'occupe') return 'occupe';
    if (info?.etat === 'defectueux') return 'defectueux';
    return 'libre';
  }
  return p <= portsUtilises ? 'occupe' : 'libre';
}

function createCompatibleWebGLRenderer() {
  const attempts = [
    { antialias: true, alpha: false, powerPreference: 'default' },
    { antialias: false, alpha: false, precision: 'mediump', failIfMajorPerformanceCaveat: false },
  ];
  for (const opts of attempts) {
    try {
      const canvas = document.createElement('canvas');
      const gl =
        canvas.getContext('webgl2', opts) ||
        canvas.getContext('webgl', opts) ||
        canvas.getContext('experimental-webgl', opts);
      if (gl) {
        return new THREE.WebGLRenderer({ ...opts, canvas, context: gl });
      }
    } catch {
      // Essayer le profil suivant
    }
  }
  return null;
}

/**
 * Jumeau interactif CSS-3D / SVG temps réel si Chrome a l'accélération matérielle WebGL désactivée :
 * Zéro image fixe : la porte/capot s'ouvre avec charnière 3D, on pivote à la souris, et chaque port/brin/tube est cliquable et animé.
 */
function InteractiveTwinFallback({
  kind,
  ouvert,
  setOuvert,
  portsTotal,
  portsUtilises,
  portsEtatMap,
  portActif,
  onSelectPort,
  tubeActif,
  brinPosActif,
  brinsDuTube,
  onSelectTube,
  onSelectFibrePos,
  onClickPoleBox,
}) {
  const [rot, setRot] = useState({ x: 10, y: -12 });
  const dragRef = useRef(null);

  function onDown(e) {
    dragRef.current = { x: e.clientX, y: e.clientY, rx: rot.x, ry: rot.y };
  }
  function onMove(e) {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    setRot({
      x: Math.max(-25, Math.min(35, dragRef.current.rx - dy * 0.25)),
      y: Math.max(-42, Math.min(42, dragRef.current.ry + dx * 0.35)),
    });
  }
  function onUp() {
    dragRef.current = null;
  }

  return (
    <div
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerLeave={onUp}
      className="relative w-full h-[290px] bg-gradient-to-b from-slate-50 via-slate-100 to-slate-200 flex items-center justify-center overflow-hidden cursor-grab active:cursor-grabbing"
      style={{ perspective: '900px' }}
    >
      <div
        className="transition-transform duration-150 ease-out"
        style={{
          transformStyle: 'preserve-3d',
          transform: `rotateX(${rot.x}deg) rotateY(${rot.y}deg)`,
        }}
      >
        {kind === 'pbo' && (
          <div className="relative w-[290px] h-[205px] rounded-2xl bg-slate-200 border-2 border-slate-400 shadow-xl p-3 flex flex-col justify-between" style={{ transformStyle: 'preserve-3d' }}>
            <div className="flex items-center justify-between text-[10px] font-extrabold text-slate-600">
              <span>PLATINE INTERNE SC/APC</span>
              <span>SPLITTER 1:{portsTotal}</span>
            </div>
            {/* Grille des connecteurs SC/APC réels avec câbles abonnés branchés */}
            <div className="grid grid-cols-4 gap-2 my-auto">
              {Array.from({ length: portsTotal }).map((_, idx) => {
                const p = idx + 1;
                const st = getPortStatus(p, portsUtilises, portsEtatMap);
                const isSel = portActif === p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onSelectPort && onSelectPort(p); }}
                    className={`relative rounded-lg p-1.5 border-2 transition-all cursor-pointer flex flex-col items-center ${
                      st === 'occupe'
                        ? 'bg-emerald-700 border-emerald-400 text-white shadow-sm'
                        : st === 'defectueux'
                          ? 'bg-amber-600 border-amber-300 text-white'
                          : 'bg-white border-emerald-500 text-slate-800'
                    } ${isSel ? 'ring-2 ring-yellow-400 scale-105' : ''}`}
                  >
                    <span className="text-[9px] font-black">P{p}</span>
                    <span className={`w-2.5 h-2.5 rounded-full mt-0.5 ${
                      st === 'occupe' ? 'bg-rose-400 animate-pulse' : st === 'defectueux' ? 'bg-amber-200' : 'bg-emerald-400'
                    }`} />
                    {st === 'occupe' && (
                      <span className="absolute -bottom-3 w-1 h-3 bg-slate-800 rounded-b" title="Câble abonné branché" />
                    )}
                  </button>
                );
              })}
            </div>
            <div className="text-[9.5px] text-slate-500 font-bold text-center">
              Cliquez un port pour le sélectionner ou faites glisser pour pivoter
            </div>

            {/* Porte 3D sur charnière gauche qui s'ouvre et se ferme réellement */}
            <div
              onClick={(e) => { e.stopPropagation(); setOuvert((v) => !v); }}
              className="absolute inset-0 rounded-2xl bg-gradient-to-br from-slate-100 to-slate-300 border-2 border-slate-400 shadow-lg flex flex-col items-center justify-center cursor-pointer"
              style={{
                transformOrigin: 'left center',
                transform: ouvert ? 'rotateY(-118deg)' : 'rotateY(0deg)',
                transition: 'transform 0.65s cubic-bezier(0.22, 1, 0.36, 1)',
                backfaceVisibility: 'visible',
              }}
            >
              <div className="px-3 py-1 rounded bg-[#142D4E] text-white text-xs font-black tracking-wider shadow">
                BOÎTIER PBO IP65
              </div>
              <div className="mt-2 w-7 h-7 rounded bg-amber-400 border border-amber-600 flex items-center justify-center text-xs font-black text-slate-900">
                !
              </div>
              <div className="mt-2 text-[10px] font-bold text-slate-600">
                Cliquer la porte pour {ouvert ? 'fermer' : 'ouvrir'}
              </div>
            </div>
          </div>
        )}

        {(kind === 'spc' || kind === 'joint') && (
          <div className="relative w-[315px] h-[205px] rounded-2xl bg-slate-800 border-2 border-slate-600 shadow-xl p-3 flex flex-col justify-between" style={{ transformStyle: 'preserve-3d' }}>
            <div className="flex items-center justify-between text-[10px] font-extrabold text-sky-300">
              <span>CASSETTE T{tubeActif} (12 SMOUV)</span>
              <div className="flex gap-1">
                {[1, 2, 3, 4].map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onSelectTube && onSelectTube(t); }}
                    className={`px-1.5 py-0.5 rounded text-[9px] font-black cursor-pointer ${
                      ((tubeActif - 1) % 4) + 1 === t ? 'bg-sky-500 text-white' : 'bg-slate-700 text-slate-300'
                    }`}
                  >
                    T{t}
                  </button>
                ))}
              </div>
            </div>

            {/* 12 Brins optiques EIA-598 animés et cliquables dans la cassette */}
            <div className="bg-slate-100 rounded-xl p-2 space-y-1 overflow-hidden">
              {(brinsDuTube || []).slice(0, 12).map((b) => {
                const hex = EIA_HEX[(b.pos - 1) % 12];
                const isSel = b.pos === brinPosActif;
                const occ = b.etat === 'soude' || b.etat === 'joint';
                return (
                  <div
                    key={b.pos}
                    onClick={(e) => { e.stopPropagation(); onSelectFibrePos && onSelectFibrePos(b.pos); }}
                    className={`flex items-center gap-1.5 cursor-pointer rounded px-1 transition ${
                      isSel ? 'bg-yellow-200/90 scale-[1.01]' : 'hover:bg-slate-200/70'
                    }`}
                    style={{ height: '10px' }}
                  >
                    <span className="text-[8px] font-black w-5 text-slate-700">F{b.num}</span>
                    <div className="flex-1 h-[3px] rounded" style={{ backgroundColor: hex }} />
                    <span
                      className={`w-6 h-[6px] rounded-full border ${
                        b.etat === 'reserve'
                          ? 'bg-purple-500 border-purple-700 animate-pulse'
                          : b.etat === 'hs'
                            ? 'bg-rose-600 border-rose-800'
                            : occ
                              ? 'bg-emerald-500 border-emerald-700'
                              : 'bg-amber-300 border-amber-500'
                      }`}
                    />
                    <div className="flex-1 h-[3px] rounded" style={{ backgroundColor: occ ? hex : '#CBD5E1' }} />
                  </div>
                );
              })}
            </div>

            {/* Couvercle IP68 articulé en 3D */}
            <div
              onClick={(e) => { e.stopPropagation(); setOuvert((v) => !v); }}
              className="absolute inset-0 rounded-2xl bg-gradient-to-b from-slate-700 to-slate-900 border-2 border-slate-500 shadow-xl flex flex-col items-center justify-center cursor-pointer"
              style={{
                transformOrigin: 'top center',
                transform: ouvert ? 'rotateX(112deg)' : 'rotateX(0deg)',
                transition: 'transform 0.65s cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            >
              <div className="px-3 py-1 rounded bg-sky-600 text-white text-xs font-black tracking-wider">
                BOÎTIER ÉPISSURAGE IP68
              </div>
              <div className="mt-2 text-[10px] text-slate-300 font-bold">
                Cliquer le capot pour {ouvert ? 'fermer' : 'ouvrir'}
              </div>
            </div>
          </div>
        )}

        {kind === 'cable' && (
          <div className="w-[300px] h-[195px] rounded-2xl bg-white border-2 border-slate-300 shadow-xl p-4 flex items-center justify-around">
            {/* Coupe radiale interactive des tubes optiques */}
            <div className="relative w-36 h-36 rounded-full bg-slate-900 border-4 border-slate-700 flex items-center justify-center shadow-inner">
              <div className="w-7 h-7 rounded-full bg-slate-300 border-2 border-slate-400 text-[7px] font-black flex items-center justify-center text-slate-700">
                FRP
              </div>
              {Array.from({ length: 12 }).map((_, i) => {
                const t = i + 1;
                const ang = ((i * 30 - 90) * Math.PI) / 180;
                const r = 46;
                const cx = Math.cos(ang) * r;
                const cy = Math.sin(ang) * r;
                const isAct = tubeActif === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onSelectTube && onSelectTube(t); }}
                    style={{
                      backgroundColor: EIA_HEX[i],
                      transform: `translate(${cx}px, ${cy}px) scale(${isAct ? 1.28 : 1})`,
                    }}
                    className={`absolute w-5 h-5 rounded-full border-2 text-[8px] font-black flex items-center justify-center transition cursor-pointer ${
                      isAct ? 'border-yellow-300 ring-2 ring-yellow-400 z-10' : 'border-white/80'
                    } ${[6, 9, 12].includes(t) ? 'text-slate-900' : 'text-white'}`}
                  >
                    {t}
                  </button>
                );
              })}
            </div>
            <div className="text-xs space-y-1.5 text-slate-700">
              <div className="font-black text-[#142D4E]">Coupe Câble Optique</div>
              <div>Tube actif : <b>T{tubeActif}</b></div>
              <div className="text-[10.5px] text-slate-500">Cliquez un tube coloré<br />pour voir ses 12 brins</div>
            </div>
          </div>
        )}

        {kind === 'poteau' && (
          <div className="w-[260px] h-[210px] rounded-2xl bg-gradient-to-b from-sky-100 to-emerald-50 border-2 border-slate-300 shadow-xl relative flex items-end justify-center pb-3">
            {/* Poteau béton + armement + boîtier cliquable */}
            <div className="w-4 h-[175px] bg-gradient-to-r from-slate-400 via-slate-300 to-slate-500 rounded-t shadow-md relative flex flex-col items-center">
              <div className="w-24 h-1.5 bg-slate-600 mt-3 rounded" title="Armement électrique" />
              <div className="w-36 h-[2px] bg-slate-800 mt-8" title="Câble fibre ADSS" />
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onClickPoleBox && onClickPoleBox(); }}
                className="mt-2 px-2 py-1 rounded bg-[#0284C7] hover:bg-[#0369A1] text-white text-[9px] font-black shadow cursor-pointer animate-pulse"
              >
                BOÎTIER PBO
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Visionneuse 3D Blender Interactive (compatible tous GPU Chrome + animation d'ouverture + jumeau interactif de secours)
 */
export default function Visionneuse3dInteractive({
  kind,
  code,
  // PBO live state
  portsTotal = 8,
  portsUtilises = 0,
  portsEtatMap = null,
  portActif = 1,
  onSelectPort,
  // SPC live state
  tubeActif = 1,
  brinPosActif = 1,
  brinsDuTube = [],
  onSelectTube,
  onSelectFibrePos,
  // Pole live state
  onClickPoleBox,
  callouts = [],
}) {
  const containerRef = useRef(null);
  const stateRef = useRef({});
  const [ouvert, setOuvert] = useState(true);
  const [chargement, setChargement] = useState(true);
  const [webglOk, setWebglOk] = useState(true);
  const [survol, setSurvol] = useState(null);

  stateRef.current = {
    kind,
    ouvert,
    portsTotal,
    portsUtilises,
    portsEtatMap,
    portActif,
    tubeActif,
    brinPosActif,
    brinsDuTube,
    onSelectPort,
    onSelectTube,
    onSelectFibrePos,
    onClickPoleBox,
  };

  useEffect(() => {
    setOuvert(true);
  }, [kind, code]);

  const syncSceneVisualsRef = useRef(null);

  useEffect(() => {
    const mount = containerRef.current;
    if (!mount) return;

    let renderer = createCompatibleWebGLRenderer();
    if (!renderer) {
      setWebglOk(false);
      setChargement(false);
      return;
    }

    let pmremGenerator = null;
    let envRT = null;
    let controls = null;
    let frameId = null;
    let disposed = false;

    try {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(mount.clientWidth || 440, mount.clientHeight || 290);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      setWebglOk(true);
    } catch {
      setWebglOk(false);
      setChargement(false);
      return;
    }

    mount.innerHTML = '';
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf1f5f9);

    try {
      pmremGenerator = new THREE.PMREMGenerator(renderer);
      envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
      scene.environment = envRT.texture;
    } catch {
      // Certains GPU logiciels n'acceptent pas PMREM float : l'éclairage 3-points prend le relais
    }

    const preset = CAMERA_PRESETS[kind] || CAMERA_PRESETS.spc;
    const camera = new THREE.PerspectiveCamera(
      36,
      (mount.clientWidth || 440) / (mount.clientHeight || 290),
      0.01,
      20
    );
    camera.position.set(...preset.pos);

    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.minDistance = 0.14;
    controls.maxDistance = 2.4;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.target.set(...preset.target);
    controls.update();

    // Arrêter la micro-rotation de présentation dès que l'utilisateur manipule la scène
    let userInteracted = false;
    const stopIntro = () => { userInteracted = true; };
    renderer.domElement.addEventListener('pointerdown', stopIntro);
    renderer.domElement.addEventListener('wheel', stopIntro, { passive: true });

    const hemi = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.1);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.45);
    keyLight.position.set(1.2, 2.2, 1.4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.75);
    fillLight.position.set(-1.5, 1.1, -0.8);
    scene.add(fillLight);

    const floorGeo = new THREE.PlaneGeometry(8, 8);
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.14 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(2.4, 24, 0xcbd5e1, 0xe2e8f0);
    grid.position.y = 0.0005;
    scene.add(grid);

    let rootModel = null;
    let lidPivot = null;
    let doorPivot = null;
    let loadTime = performance.now();
    const namedObjects = new Map();
    const origEmissive = new Map();

    function applyLiveState() {
      if (!rootModel) return;
      const st = stateRef.current;

      origEmissive.forEach((em, mesh) => {
        if (mesh.material && mesh.material.emissive) {
          mesh.material.emissive.copy(em.color);
          mesh.material.emissiveIntensity = em.intensity;
        }
      });

      if (st.kind === 'pbo') {
        for (let p = 1; p <= 16; p++) {
          const enabled = p <= st.portsTotal;
          const pStat = getPortStatus(p, st.portsUtilises, st.portsEtatMap);
          const occupe = pStat === 'occupe';
          const defectueux = pStat === 'defectueux';
          const isSel = p === st.portActif;

          const adapter = namedObjects.get(`SC_APC_Adapter_P${p}`);
          const plug = namedObjects.get(`SC_Plug_P${p}`);
          const boot = namedObjects.get(`SC_Boot_P${p}`);
          const drop = namedObjects.get(`Subscriber_Drop_P${p}`);
          const ferrule = namedObjects.get(`Ferrule_P${p}`);
          const led = namedObjects.get(`Port_LED_P${p}`);

          if (adapter) adapter.visible = enabled;
          if (plug) plug.visible = enabled && occupe;
          if (boot) boot.visible = enabled && occupe;
          if (drop) drop.visible = enabled && occupe;
          if (ferrule) ferrule.visible = enabled && !occupe;
          if (led) {
            led.visible = enabled;
            if (led.material) {
              const colHex = isSel
                ? 0xfacc15
                : occupe
                  ? 0xef4444
                  : defectueux
                    ? 0xf97316
                    : 0x10b981;
              led.material.color.setHex(colHex);
              if (led.material.emissive) {
                led.material.emissive.setHex(colHex);
                led.material.emissiveIntensity = isSel ? 1.4 : 0.7;
              }
            }
          }
          if (isSel && adapter?.material?.emissive) {
            adapter.material.emissive.setHex(0xfacc15);
            adapter.material.emissiveIntensity = 0.6;
          }
          if (isSel && drop?.material?.emissive) {
            drop.material.emissive.setHex(0x38bdf8);
            drop.material.emissiveIntensity = 0.55;
          }
        }
      } else if (st.kind === 'spc' || st.kind === 'joint') {
        const brins = st.brinsDuTube || [];
        for (let pos = 1; pos <= 12; pos++) {
          const isSel = pos === st.brinPosActif;
          const bInfo = brins.find((b) => b.pos === pos);
          const fIn = namedObjects.get(`Fiber_In_F${pos}`);
          const fOut = namedObjects.get(`Fiber_Out_F${pos}`);
          const smouv = namedObjects.get(`Smouv_Sleeve_F${pos}`);

          [fIn, fOut].forEach((m) => {
            if (m?.material?.emissive && isSel) {
              m.material.emissive.setHex(0xfacc15);
              m.material.emissiveIntensity = 0.85;
            }
          });
          if (smouv?.material) {
            const hex =
              isSel
                ? 0xfacc15
                : bInfo?.etat === 'soude'
                  ? 0x10b981
                  : bInfo?.etat === 'reserve'
                    ? 0x9333ea
                    : bInfo?.etat === 'hs'
                      ? 0xdc2626
                      : bInfo?.etat === 'joint'
                        ? 0xf97316
                        : bInfo?.etat === 'passage'
                          ? 0x0284c7
                          : 0xf59e0b;
            if (smouv.material.emissive) {
              smouv.material.emissive.setHex(hex);
              smouv.material.emissiveIntensity = isSel ? 0.95 : 0.4;
            }
          }
        }
        for (let t = 1; t <= 4; t++) {
          const tab = namedObjects.get(`Cassette_Tab_T${t}`);
          if (tab?.material?.emissive && ((st.tubeActif - 1) % 4) + 1 === t) {
            tab.material.emissive.setHex(0x38bdf8);
            tab.material.emissiveIntensity = 0.7;
          }
        }
      } else if (st.kind === 'cable') {
        const tube = namedObjects.get(`Loose_Buffer_Tube_T${st.tubeActif}`);
        if (tube?.material?.emissive) {
          tube.material.emissive.setHex(0xfacc15);
          tube.material.emissiveIntensity = 0.75;
        }
      }
    }
    syncSceneVisualsRef.current = applyLiveState;

    setChargement(true);
    const loader = new GLTFLoader();
    const url = MODEL_URLS[kind] || MODEL_URLS.spc;
    loader.load(
      url,
      (gltf) => {
        if (disposed) return;
        rootModel = gltf.scene;
        rootModel.traverse((obj) => {
          if (obj.name) {
            namedObjects.set(obj.name, obj);
            if (obj.name === 'SPC_Lid_Hinge_Pivot') {
              lidPivot = obj;
              // Démarrer fermé à 0 pour que l'opérateur voie réellement le boîtier s'ouvrir avec fluidité!
              lidPivot.rotation.x = 0;
            }
            if (obj.name === 'PBO_Door_Pivot') {
              doorPivot = obj;
              doorPivot.rotation.y = 0;
            }
          }
          if (obj.isMesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            if (obj.material) {
              obj.material = obj.material.clone();
              if (obj.material.emissive) {
                origEmissive.set(obj, {
                  color: obj.material.emissive.clone(),
                  intensity: obj.material.emissiveIntensity || 0,
                });
              }
            }
          }
        });
        loadTime = performance.now();
        scene.add(rootModel);
        applyLiveState();
        setChargement(false);
      },
      undefined,
      () => {
        if (!disposed) {
          setWebglOk(false);
          setChargement(false);
        }
      }
    );

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };

    function getHit(clientX, clientY) {
      if (!rootModel || !renderer) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(rootModel.children, true);
      for (const h of hits) {
        if (!h.object.visible) continue;
        const meta = parseMeshMeta(h.object.name);
        if (meta) return { hit: h, meta };
      }
      return null;
    }

    function onPointerDown(e) {
      downPos = { x: e.clientX, y: e.clientY };
    }

    function onPointerMove(e) {
      const res = getHit(e.clientX, e.clientY);
      if (!res) {
        renderer.domElement.style.cursor = 'grab';
        setSurvol(null);
        return;
      }
      renderer.domElement.style.cursor = 'pointer';
      const st = stateRef.current;
      let txt = res.meta.label || '';
      if (res.meta.kind === 'pbo_port') {
        const pStat = getPortStatus(res.meta.port, st.portsUtilises, st.portsEtatMap);
        txt = `Port ${res.meta.port} · ${
          pStat === 'occupe'
            ? 'Occupé (câble abonné branché)'
            : pStat === 'defectueux'
              ? 'Défectueux / Sali'
              : 'Libre (cliquer pour gérer)'
        }`;
      } else if (res.meta.kind === 'spc_fiber') {
        const b = (st.brinsDuTube || []).find((x) => x.pos === res.meta.pos);
        txt = b ? `Brin F${b.num} · ${b.badge} -> ${b.cible}` : `Brin #${res.meta.pos}`;
      } else if (res.meta.kind === 'spc_cassette') {
        txt = `Cassette Tube T${res.meta.tube} (cliquer pour afficher)`;
      } else if (res.meta.kind === 'cable_tube') {
        txt = `Tube optique T${res.meta.tube} (cliquer pour inspecter)`;
      }
      setSurvol(txt);
    }

    function onPointerUp(e) {
      const dx = e.clientX - downPos.x;
      const dy = e.clientY - downPos.y;
      if (Math.hypot(dx, dy) > 6) return;
      const res = getHit(e.clientX, e.clientY);
      if (!res) return;
      const st = stateRef.current;
      if (res.meta.kind === 'toggle_lid' || res.meta.kind === 'toggle_door') {
        setOuvert((v) => !v);
      } else if (res.meta.kind === 'pbo_port' && st.onSelectPort) {
        st.onSelectPort(res.meta.port);
      } else if (res.meta.kind === 'spc_fiber' && st.onSelectFibrePos) {
        st.onSelectFibrePos(res.meta.pos);
      } else if ((res.meta.kind === 'spc_cassette' || res.meta.kind === 'cable_tube') && st.onSelectTube) {
        st.onSelectTube(res.meta.tube);
      } else if (res.meta.kind === 'pole_box' && st.onClickPoleBox) {
        st.onClickPoleBox();
      }
    }

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const ro = new ResizeObserver(() => {
      if (!mount || !renderer || disposed) return;
      const w = mount.clientWidth || 440;
      const h = mount.clientHeight || 290;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(mount);

    function animate() {
      if (disposed) return;
      frameId = requestAnimationFrame(animate);
      const st = stateRef.current;
      if (lidPivot) {
        const targetRot = st.ouvert ? -1.82 : 0.0;
        lidPivot.rotation.x += (targetRot - lidPivot.rotation.x) * 0.11;
      }
      if (doorPivot) {
        const targetRot = st.ouvert ? -1.92 : 0.0;
        doorPivot.rotation.y += (targetRot - doorPivot.rotation.y) * 0.11;
      }
      // Légère oscillation vivante de présentation tant que l'utilisateur n'a pas saisi la caméra
      if (rootModel && !userInteracted) {
        const elapsed = (performance.now() - loadTime) * 0.001;
        rootModel.rotation.y = Math.sin(elapsed * 0.85) * 0.08;
      }
      controls.update();
      renderer.render(scene, camera);
    }
    animate();

    return () => {
      disposed = true;
      syncSceneVisualsRef.current = null;
      if (frameId) cancelAnimationFrame(frameId);
      ro.disconnect();
      if (renderer?.domElement) {
        renderer.domElement.removeEventListener('pointerdown', stopIntro);
        renderer.domElement.removeEventListener('wheel', stopIntro);
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('pointermove', onPointerMove);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
      }
      controls?.dispose();
      envRT?.dispose();
      pmremGenerator?.dispose();
      if (renderer) {
        renderer.dispose();
        try { renderer.forceContextLoss(); } catch {}
      }
    };
  }, [kind, code]);

  useEffect(() => {
    if (syncSceneVisualsRef.current) {
      syncSceneVisualsRef.current();
    }
  }, [portsTotal, portsUtilises, portsEtatMap, portActif, tubeActif, brinPosActif, brinsDuTube]);

  const hasToggle = kind === 'spc' || kind === 'joint' || kind === 'pbo';

  return (
    <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 select-none shadow-inner">
      {/* Barre de contrôles au-dessus de la scène */}
      <div className="absolute top-2.5 left-2.5 right-2.5 z-10 flex flex-wrap items-center justify-between gap-1.5 pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-1.5">
          {hasToggle && (
            <div className="inline-flex rounded-lg bg-white/95 backdrop-blur-xs p-0.5 border border-slate-200 shadow-sm">
              <button
                type="button"
                onClick={() => setOuvert(true)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                  ouvert ? 'bg-[#0284C7] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {kind === 'pbo' ? 'Porte ouverte' : 'Boîtier ouvert'}
              </button>
              <button
                type="button"
                onClick={() => setOuvert(false)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                  !ouvert ? 'bg-[#142D4E] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {kind === 'pbo' ? 'Porte fermée' : 'Boîtier fermé'}
              </button>
            </div>
          )}
        </div>
        <span className="px-2.5 py-1 rounded-lg bg-white/90 border border-slate-200 text-[10.5px] font-bold text-[#142D4E] shadow-xs">
          3D Interactif · Cliquer &amp; Pivoter
        </span>
      </div>

      {survol && (
        <div className="absolute bottom-10 left-1/2 -translate-x-1/2 z-10 px-3 py-1 rounded-full bg-white/95 border border-sky-300 text-xs font-bold text-[#142D4E] shadow-md pointer-events-none whitespace-nowrap">
          {survol}
        </div>
      )}

      {webglOk ? (
        <div className="relative w-full h-[290px] bg-gradient-to-b from-slate-50 to-slate-200/80">
          <div ref={containerRef} className="w-full h-full" />
          {chargement && (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-100/85 text-xs font-bold text-[#142D4E]">
              Chargement du modèle 3D interactif...
            </div>
          )}
        </div>
      ) : (
        <InteractiveTwinFallback
          kind={kind}
          ouvert={ouvert}
          setOuvert={setOuvert}
          portsTotal={portsTotal}
          portsUtilises={portsUtilises}
          portsEtatMap={portsEtatMap}
          portActif={portActif}
          onSelectPort={onSelectPort}
          tubeActif={tubeActif}
          brinPosActif={brinPosActif}
          brinsDuTube={brinsDuTube}
          onSelectTube={onSelectTube}
          onSelectFibrePos={onSelectFibrePos}
          onClickPoleBox={onClickPoleBox}
        />
      )}

      {callouts.length > 0 && (
        <div className="px-3 py-1.5 bg-white/95 border-t border-slate-200 flex flex-wrap items-center gap-1.5 text-[10.5px] font-semibold text-slate-600">
          {callouts.map((c, idx) => (
            <span key={idx} className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700">
              {c}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
