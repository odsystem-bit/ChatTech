import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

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

const FALLBACK_IMAGES = {
  spc: '/models/telecom/spc_open.webp',
  joint: '/models/telecom/spc_open.webp',
  pbo: '/models/telecom/pbo_open.webp',
  cable: '/models/telecom/cable_cutaway.webp',
  poteau: '/models/telecom/pole_assembly.webp',
};

function parseMeshMeta(name) {
  if (!name) return null;
  // PBO Ports
  const mPort = name.match(/^(SC_APC_Adapter|SC_Plug|SC_Boot|Subscriber_Drop|Ferrule|Port_LED)_P(\d+)/);
  if (mPort) return { kind: 'pbo_port', part: mPort[1], port: Number(mPort[2]) };
  if (/^(PBO_Front_Door|Door_Badge_Plate|Laser_Triangle_Plate)/.test(name)) {
    return { kind: 'toggle_door', label: 'Porte du boîtier PBO (cliquer pour ouvrir / fermer)' };
  }
  // SPC Lid, Cassettes, Fibers & Cables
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
  // Cable cutaway tubes
  const mTube = name.match(/^(Loose_Buffer_Tube_T|Optical_Fiber_T)(\d+)/);
  if (mTube) return { kind: 'cable_tube', tube: Number(mTube[2]) };
  if (name.startsWith('Step1_')) return { kind: 'cable_layer', label: 'Gaine extérieure PEHD étanche' };
  if (name.startsWith('Step2_Armor') || name.startsWith('Armor_')) return { kind: 'cable_layer', label: 'Armure acier annelée anti-rongeurs' };
  if (name.startsWith('Kevlar_')) return { kind: 'cable_layer', label: 'Mèches aramide Kevlar (traction)' };
  if (name.startsWith('Step3_Central_FRP')) return { kind: 'cable_layer', label: 'Porteur central diélectrique FRP' };
  // Pole parts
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

/**
 * Visionneuse 3D Blender Interactive (fond studio clair, zéro noir, raycasting direct sur câbles/ports/fibres/capots)
 */
export default function Visionneuse3dInteractive({
  kind,
  code,
  // PBO live state
  portsTotal = 8,
  portsUtilises = 0,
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

  // Garder les props dynamiques accessibles dans la boucle d'animation et le raycaster sans recréer le contexte WebGL
  stateRef.current = {
    kind,
    ouvert,
    portsTotal,
    portsUtilises,
    portActif,
    tubeActif,
    brinPosActif,
    brinsDuTube,
    onSelectPort,
    onSelectTube,
    onSelectFibrePos,
    onClickPoleBox,
  };

  // Réouvrir automatiquement le boîtier quand on change d'élément sélectionné
  useEffect(() => {
    setOuvert(true);
  }, [kind, code]);

  // Ref vers fonction de mise à jour des matériaux / visibilités 3D
  const syncSceneVisualsRef = useRef(null);

  useEffect(() => {
    const mount = containerRef.current;
    if (!mount) return;

    let renderer = null;
    let pmremGenerator = null;
    let envRT = null;
    let controls = null;
    let frameId = null;
    let disposed = false;

    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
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

    // Scène studio CLAIRE (blanc / gris perle architectural, zéro noir)
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf1f5f9);

    pmremGenerator = new THREE.PMREMGenerator(renderer);
    envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;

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

    // Éclairage studio clair 3 points + ombre douce au sol
    const hemi = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.05);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.45);
    keyLight.position.set(1.2, 2.2, 1.4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.7);
    fillLight.position.set(-1.5, 1.1, -0.8);
    scene.add(fillLight);

    const floorGeo = new THREE.PlaneGeometry(8, 8);
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.14 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    floor.receiveShadow = true;
    scene.add(floor);

    // Grille technique subtile claire
    const grid = new THREE.GridHelper(2.4, 24, 0xcbd5e1, 0xe2e8f0);
    grid.position.y = 0.0005;
    scene.add(grid);

    let rootModel = null;
    let lidPivot = null;
    let doorPivot = null;
    const namedObjects = new Map();
    const origEmissive = new Map();

    // Fonction qui applique en temps réel l'état BDD sur le modèle 3D (câbles branchés, LEDs vert/rouge, brins actifs)
    function applyLiveState() {
      if (!rootModel) return;
      const st = stateRef.current;

      // Reset emissive highlights
      origEmissive.forEach((em, mesh) => {
        if (mesh.material && mesh.material.emissive) {
          mesh.material.emissive.copy(em.color);
          mesh.material.emissiveIntensity = em.intensity;
        }
      });

      if (st.kind === 'pbo') {
        for (let p = 1; p <= 16; p++) {
          const enabled = p <= st.portsTotal;
          const occupe = p <= st.portsUtilises;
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
              const colHex = isSel ? 0xfacc15 : occupe ? 0xef4444 : 0x10b981;
              led.material.color.setHex(colHex);
              if (led.material.emissive) {
                led.material.emissive.setHex(colHex);
                led.material.emissiveIntensity = isSel ? 1.4 : 0.65;
              }
            }
          }
          if (isSel && adapter?.material?.emissive) {
            adapter.material.emissive.setHex(0xfacc15);
            adapter.material.emissiveIntensity = 0.55;
          }
          if (isSel && drop?.material?.emissive) {
            drop.material.emissive.setHex(0x38bdf8);
            drop.material.emissiveIntensity = 0.5;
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
                  : bInfo?.etat === 'joint'
                    ? 0xf97316
                    : bInfo?.etat === 'passage'
                      ? 0x0284c7
                      : 0xf59e0b;
            if (smouv.material.emissive) {
              smouv.material.emissive.setHex(hex);
              smouv.material.emissiveIntensity = isSel ? 0.9 : 0.35;
            }
          }
        }
        // Highlight active cassette tab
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

    // Chargement du modèle 3D Blender (.glb)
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
            if (obj.name === 'SPC_Lid_Hinge_Pivot') lidPivot = obj;
            if (obj.name === 'PBO_Door_Pivot') doorPivot = obj;
          }
          if (obj.isMesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            // Cloner le matériau pour permettre la coloration/sélection individuelle par port ou brin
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

    // Raycasting interactif (survol + clic direct sur les pièces 3D)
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
        const occ = res.meta.port <= st.portsUtilises;
        txt = `Port ${res.meta.port} · ${occ ? 'Occupé (câble abonné branché)' : 'Libre (disponible)'}`;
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
      if (Math.hypot(dx, dy) > 6) return; // c'était une rotation caméra, pas un clic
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

    // Resize responsive
    const ro = new ResizeObserver(() => {
      if (!mount || !renderer || disposed) return;
      const w = mount.clientWidth || 440;
      const h = mount.clientHeight || 290;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(mount);

    // Boucle d'animation fluide (ouverture/fermeture capot & porte en temps réel)
    function animate() {
      if (disposed) return;
      frameId = requestAnimationFrame(animate);
      const st = stateRef.current;
      if (lidPivot) {
        const targetRot = st.ouvert ? -1.82 : 0.0;
        lidPivot.rotation.x += (targetRot - lidPivot.rotation.x) * 0.14;
      }
      if (doorPivot) {
        const targetRot = st.ouvert ? -1.92 : 0.0;
        doorPivot.rotation.y += (targetRot - doorPivot.rotation.y) * 0.14;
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
  }, [kind]);

  // Mettre à jour les câbles / ports / brins en 3D dès que la BDD ou la sélection change
  useEffect(() => {
    if (syncSceneVisualsRef.current) {
      syncSceneVisualsRef.current();
    }
  }, [portsTotal, portsUtilises, portActif, tubeActif, brinPosActif, brinsDuTube]);

  const hasToggle = kind === 'spc' || kind === 'joint' || kind === 'pbo';

  return (
    <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 select-none shadow-inner">
      {/* Barre de contrôles claire au-dessus de la scène 3D */}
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

      {/* Info-bulle dynamique au survol d'une pièce 3D (port, câble, brin, couvercle) */}
      {survol && (
        <div className="absolute bottom-10 left-1/2 -translate-x-1/2 z-10 px-3 py-1 rounded-full bg-white/95 border border-sky-300 text-xs font-bold text-[#142D4E] shadow-md pointer-events-none whitespace-nowrap">
          {survol}
        </div>
      )}

      {/* Canvas 3D WebGL fond clair ou repli sécurisé */}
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
        <div className="relative w-full h-[260px] bg-slate-100 flex items-center justify-center">
          <img
            src={FALLBACK_IMAGES[kind] || FALLBACK_IMAGES.spc}
            alt="Vue équipement"
            className="w-full h-full object-cover"
          />
        </div>
      )}

      {/* Légende claire en bas */}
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
