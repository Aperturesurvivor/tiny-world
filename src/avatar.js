import * as THREE from 'three';

// A small low-poly explorer: padded suit, round helmet, backpack with a
// jetpack flame. Origin at the feet, facing -Z, +Y up.
const SUIT = '#d4693a';
const SUIT_DARK = '#7d4a34';
const ACCENT = '#ece3cf';
const BOOT = '#4a3a2e';
const VISOR = '#1d2b3a';

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...opts });
}

export class Avatar {
  constructor() {
    this.group = new THREE.Group();
    const g = this.group;
    const suit = mat(SUIT);
    const suitDark = mat(SUIT_DARK);
    const accent = mat(ACCENT);
    const boot = mat(BOOT);

    // Hips pivot for the legs.
    const legGeo = new THREE.CapsuleGeometry(0.1, 0.42, 3, 7).translate(0, -0.31, 0);
    const bootGeo = new THREE.BoxGeometry(0.17, 0.12, 0.26).translate(0, -0.62, -0.04);
    this.legs = [-1, 1].map((s) => {
      const pivot = new THREE.Group();
      pivot.position.set(0.12 * s, 0.78, 0);
      pivot.add(new THREE.Mesh(legGeo, suit), new THREE.Mesh(bootGeo, boot));
      g.add(pivot);
      return pivot;
    });

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.32, 3, 8).scale(1, 1, 0.78), suit);
    torso.position.y = 1.08;
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.245, 0.245, 0.07, 8).scale(1, 1, 0.8), accent);
    belt.position.y = 0.86;
    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.06), accent);
    chest.position.set(0, 1.18, -0.19);
    g.add(torso, belt, chest);

    // Arms pivot at the shoulders.
    const armGeo = new THREE.CapsuleGeometry(0.075, 0.4, 3, 7).translate(0, -0.27, 0);
    const gloveGeo = new THREE.SphereGeometry(0.085, 7, 5).translate(0, -0.54, 0);
    this.arms = [-1, 1].map((s) => {
      const pivot = new THREE.Group();
      pivot.position.set(0.32 * s, 1.34, 0);
      pivot.rotation.z = 0.12 * s;
      pivot.add(new THREE.Mesh(armGeo, suit), new THREE.Mesh(gloveGeo, suitDark));
      g.add(pivot);
      return pivot;
    });

    // Helmet: hidden in first person (the camera sits inside it).
    this.head = new THREE.Group();
    this.head.position.y = 1.6;
    const helmet = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 2), accent);
    const visor = new THREE.Mesh(
      new THREE.SphereGeometry(0.2, 12, 8, Math.PI * 0.2, Math.PI * 0.6, Math.PI * 0.3, Math.PI * 0.35),
      mat(VISOR, { roughness: 0.2, metalness: 0.4, flatShading: false }),
    );
    visor.rotation.y = Math.PI; // face -Z
    visor.scale.setScalar(1.06);
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 4), suitDark);
    antenna.position.set(0.13, 0.22, 0.05);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 4), mat('#ff9a3c', { emissive: '#ff7a1c', emissiveIntensity: 0.8 }));
    tip.position.set(0.13, 0.34, 0.05);
    this.head.add(helmet, visor, antenna, tip);
    g.add(this.head);

    // Backpack and jet nozzles.
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.46, 0.2), mat('#5d6b70'));
    pack.position.set(0, 1.12, 0.27);
    g.add(pack);
    const nozzleGeo = new THREE.CylinderGeometry(0.05, 0.065, 0.1, 6);
    const flameMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffb25c').multiplyScalar(2.4),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flameGeo = new THREE.ConeGeometry(0.06, 0.45, 7, 1, true).rotateX(Math.PI).translate(0, -0.27, 0);
    this.flames = [-1, 1].map((s) => {
      const nozzle = new THREE.Mesh(nozzleGeo, accent);
      nozzle.position.set(0.1 * s, 0.86, 0.29);
      const flame = new THREE.Mesh(flameGeo, flameMat);
      flame.position.copy(nozzle.position);
      flame.visible = false;
      g.add(nozzle, flame);
      return flame;
    });

    g.traverse((o) => {
      if (o.isMesh && o.material !== flameMat) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    this.t = 0;
  }

  // phase: walk cycle; amp: 0..1 stride; air: in the air; thrust: jet lit.
  animate(dt, { phase, amp, air, thrust, firstPerson }) {
    this.t += dt;
    const swing = Math.sin(phase) * 0.7 * amp;
    const tuck = air ? 0.35 : 0;
    this.legs[0].rotation.x = swing + tuck;
    this.legs[1].rotation.x = -swing + tuck * 0.6;
    this.arms[0].rotation.x = -swing * 0.8 + (air ? -0.5 : 0);
    this.arms[1].rotation.x = swing * 0.8 + (air ? -0.5 : 0);
    this.head.visible = !firstPerson;
    for (const f of this.flames) {
      f.visible = thrust;
      if (thrust) f.scale.set(1, 0.8 + Math.random() * 0.5, 1);
    }
  }
}
