import * as THREE from 'three';
import { attachEye } from '../skills/game-eye/templates/eye.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight); document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color('#141a26');
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, .1, 100);
camera.position.set(4, 3, 7); camera.lookAt(0, .7, 0);
scene.add(new THREE.HemisphereLight('#dfeaff', '#30363f', 2));
const sun = new THREE.DirectionalLight('#ffffff', 2); sun.position.set(3, 6, 4); scene.add(sun);
const add = (name, shape, color, x, y, z) => { const o = new THREE.Mesh(shape, new THREE.MeshStandardMaterial({ color })); o.name = name; o.position.set(x, y, z); scene.add(o); return o; };
const floor = add('floor', new THREE.PlaneGeometry(14, 14), '#3b4657', 0, 0, 0); floor.rotation.x = -Math.PI / 2;
const box = add('red_box', new THREE.BoxGeometry(1.4, 1.4, 1.4), '#d8443c', 0, .7, 0);
add('blue_ball', new THREE.SphereGeometry(.9, 32, 20), '#3d7be0', -1.6, .9, -2);
add('gold_cone', new THREE.ConeGeometry(.7, 1.8, 32), '#e0b040', 2.2, .9, -.5);

renderer.setAnimationLoop((t) => { box.rotation.y = t / 2000; renderer.render(scene, camera); });
attachEye({ THREE, scene, camera, renderer, state: () => ({ boxTurn: +box.rotation.y.toFixed(2) }) });
