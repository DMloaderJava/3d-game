import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader();
const modelCache = new Map<string, Promise<THREE.Group>>();

export interface CharacterMotion {
  mixer: THREE.AnimationMixer;
  play: (name: string, oneShot?: boolean) => void;
  current: string;
  oneShot: boolean;
}

export function loadCharacterModel(url: string): Promise<THREE.Group> {
  let pending = modelCache.get(url);
  if (!pending) {
    pending = new Promise<THREE.Group>((resolve, reject) => {
      loader.load(url, (gltf) => resolve(gltf.scene), undefined, reject);
    });
    modelCache.set(url, pending);
    pending.catch(() => modelCache.delete(url));
  }
  return pending.then((model) => model.clone(true));
}

export function fitCharacterToHeight(model: THREE.Group, targetHeight: number): void {
  model.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(model);
  const height = Math.max(0.001, bounds.max.y - bounds.min.y);
  const scale = targetHeight / height;
  model.scale.multiplyScalar(scale);
  model.position.y -= bounds.min.y * scale;
}

export function createCharacterMotion(
  root: THREE.Object3D,
  kind: 'resident' | 'guard',
): CharacterMotion {
  const resident = kind === 'resident';
  const clips = resident
    ? [
        new THREE.AnimationClip('idle', 2, [
          new THREE.NumberKeyframeTrack('.position[y]', [0, 1, 2], [0, 0.025, 0]),
          new THREE.NumberKeyframeTrack('.rotation[z]', [0, 1, 2], [0, 0.012, 0]),
        ]),
        new THREE.AnimationClip('greet', 1.15, [
          new THREE.NumberKeyframeTrack('.position[y]', [0, 0.45, 1.15], [0, 0.035, 0]),
          new THREE.NumberKeyframeTrack('.rotation[x]', [0, 0.55, 1.15], [0, -0.13, 0]),
          new THREE.NumberKeyframeTrack('.rotation[z]', [0, 0.3, 0.65, 1.15], [0, 0.16, -0.12, 0]),
        ]),
      ]
    : [
        new THREE.AnimationClip('idle', 1.8, [
          new THREE.NumberKeyframeTrack('.position[y]', [0, 0.9, 1.8], [0, 0.025, 0]),
          new THREE.NumberKeyframeTrack('.rotation[z]', [0, 0.9, 1.8], [0, 0.008, 0]),
        ]),
        new THREE.AnimationClip('walk', 0.8, [
          new THREE.NumberKeyframeTrack('.position[y]', [0, 0.2, 0.4, 0.6, 0.8], [0, 0.055, 0, 0.055, 0]),
          new THREE.NumberKeyframeTrack('.rotation[x]', [0, 0.2, 0.4, 0.6, 0.8], [-0.035, 0.035, -0.035, 0.035, -0.035]),
          new THREE.NumberKeyframeTrack('.rotation[z]', [0, 0.2, 0.4, 0.6, 0.8], [-0.025, 0.025, -0.025, 0.025, -0.025]),
        ]),
        new THREE.AnimationClip('slash', 0.72, [
          new THREE.NumberKeyframeTrack('.position[z]', [0, 0.18, 0.38, 0.72], [0, 0.02, 0.22, 0]),
          new THREE.NumberKeyframeTrack('.rotation[x]', [0, 0.18, 0.38, 0.72], [0, -0.08, 0.16, 0]),
          new THREE.NumberKeyframeTrack('.rotation[z]', [0, 0.18, 0.38, 0.72], [0, -0.1, 0.13, 0]),
        ]),
        new THREE.AnimationClip('hurt', 0.42, [
          new THREE.NumberKeyframeTrack('.rotation[z]', [0, 0.12, 0.42], [0, -0.18, 0]),
          new THREE.NumberKeyframeTrack('.position[y]', [0, 0.12, 0.42], [0, 0.025, 0]),
        ]),
      ];

  const mixer = new THREE.AnimationMixer(root);
  const actions = new Map(clips.map((clip) => [clip.name, mixer.clipAction(clip)]));
  const motion: CharacterMotion = {
    mixer,
    current: '',
    oneShot: false,
    play(name: string, oneShot = false) {
      if (motion.current === name) return;
      const next = actions.get(name);
      if (!next) return;
      if (motion.current) actions.get(motion.current)?.fadeOut(0.16);
      motion.current = name;
      motion.oneShot = oneShot;
      next.reset();
      next.setLoop(oneShot ? THREE.LoopOnce : THREE.LoopRepeat, oneShot ? 1 : Infinity);
      next.clampWhenFinished = oneShot;
      next.fadeIn(0.16).play();
    },
  };
  mixer.addEventListener('finished', (event) => {
    if (motion.oneShot && event.action === actions.get(motion.current)) {
      motion.oneShot = false;
      motion.play('idle');
    }
  });
  motion.play('idle');
  return motion;
}
