import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EDGES, SPINE } from './camera-utils';

export default function SpineScene({ points }) {
  const element = useRef(null);
  const sceneRef = useRef(null);
  useEffect(() => {
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true }); }
    catch { element.current.textContent = 'Для 3D потрібна підтримка WebGL у браузері.'; return; }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    element.current.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#152e2b');
    const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
    camera.position.set(2.3, 1.2, 3.5);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    const group = new THREE.Group(); scene.add(group);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x375c50, 3));
    const light = new THREE.DirectionalLight(0xffffff, 3); light.position.set(2, 4, 3); scene.add(light);
    const grid = new THREE.GridHelper(5, 20, '#49665f', '#27453e'); grid.position.y = -1.1; scene.add(grid);
    sceneRef.current = group;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      renderer.setSize(width, height); camera.aspect = width / height; camera.updateProjectionMatrix();
    });
    observer.observe(element.current);
    renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
    return () => {
      observer.disconnect(); renderer.setAnimationLoop(null); controls.dispose();
      scene.traverse(object => { object.geometry?.dispose(); object.material?.dispose(); });
      renderer.dispose(); renderer.domElement.remove(); sceneRef.current = null;
    };
  }, []);
  useEffect(() => {
    const group = sceneRef.current;
    if (!group) return;
    group.traverse(object => { object.geometry?.dispose(); object.material?.dispose(); });
    group.clear();
    const entries = Object.entries(points || {});
    if (!entries.length) return;
    const origin = points.hip || entries[0][1];
    const vector = p => new THREE.Vector3(p[0] - origin[0], -(p[1] - origin[1]), -(p[2] - origin[2]));
    const mapped = Object.fromEntries(entries.map(([name, p]) => [name, vector(p)]));
    for (const [name, p] of Object.entries(mapped)) {
      const node = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8),
        new THREE.MeshStandardMaterial({ color: SPINE.includes(name) ? '#efb57a' : '#b6ded0' }));
      node.position.copy(p); group.add(node);
    }
    for (const [a, b] of EDGES) if (mapped[a] && mapped[b]) {
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([mapped[a], mapped[b]]),
        new THREE.LineBasicMaterial({ color: '#9fbcb2' })));
    }
    // Only consecutive valid points form a curve. Missing segments remain visible gaps.
    let chain = [];
    function addCurve() {
      if (chain.length < 3) { chain = []; return; }
      const curve = new THREE.CatmullRomCurve3(chain, false, 'centripetal');
      group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.009, 6, false),
        new THREE.MeshStandardMaterial({ color: '#dca067' })));
      const count = Math.min(60, Math.max(2, Math.round(curve.getLength() / 0.035)));
      for (let i = 0; i < count; i++) {
        const t = i / Math.max(count - 1, 1);
        const vertebra = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.022, 0.018, 8),
          new THREE.MeshStandardMaterial({ color: '#eee0ca', roughness: 0.8 }));
        vertebra.position.copy(curve.getPointAt(t));
        vertebra.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), curve.getTangentAt(t).normalize());
        group.add(vertebra);
      }
      chain = [];
    }
    for (const name of SPINE) { if (mapped[name]) chain.push(mapped[name]); else addCurve(); }
    addCurve();
  }, [points]);
  return <div className="spine-scene" ref={element} aria-label="Інтерактивна оціночна 3D-модель спини"/>;
}
