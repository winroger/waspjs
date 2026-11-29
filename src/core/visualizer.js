/** WaspJS — minimal Z-up Three.js browser viewer; requires DOM and WebGL. */
import * as THREE from 'three';
import * as CameraControlsModule from 'camera-controls';

/** @type {typeof import('camera-controls').default} */
const CameraControls = CameraControlsModule.default?.default?.install
  ? CameraControlsModule.default.default
  : CameraControlsModule.default?.install
    ? CameraControlsModule.default
    : CameraControlsModule;

// camera-controls needs the Three.js classes once; installing on first use keeps
// importing the package free of side effects.
let isCameraControlsInstalled = false;

/**
 * A CSS selector or an element; null when nothing is found.
 * @param {string|HTMLElement|null|undefined} target
 * @returns {HTMLElement|null}
 */
function resolveElement(target) {
  return typeof target === 'string' ? document.querySelector(target) : (target ?? null);
}

/** Minimal Three.js scene wrapper for rendering aggregated parts. */
export class Visualizer {
  /**
   * Create a Z-up browser scene and start its animation/resize lifecycle.
   * Requires a DOM, a container and WebGL. Call dispose() on teardown.
   * @param {string|HTMLElement} [containerId='#threejs-container'] CSS selector or element
   * @param {string|HTMLElement} [parentContainerId=containerId] Sizing element or selector
   * @throws {Error} No container can be resolved or WebGL renderer creation fails
   */
  constructor(containerId = '#threejs-container', parentContainerId = containerId) {
    const container = resolveElement(containerId);
    if (!container) {
      throw new Error('Visualizer container element not found.');
    }
    /** @type {HTMLElement} Element that holds the renderer canvas */
    this.container = container;
    /** @type {HTMLElement} Element whose size the renderer follows */
    this.parentContainer = resolveElement(parentContainerId) || container;

    const { width, height } = containerSize(this.parentContainer, this.container);
    this.width = width;
    this.height = height;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(75, this.width / this.height, 0.1, 5000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(250, 150, 100);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setSize(this.width, this.height);
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.container.appendChild(this.renderer.domElement);

    this.clock = new THREE.Clock();

    if (!isCameraControlsInstalled) {
      CameraControls.install({ THREE });
      isCameraControlsInstalled = true;
    }
    /** @type {import('camera-controls').default} */
    this.cameraControls = new CameraControls(this.camera, this.renderer.domElement);
    this.cameraControls.minDistance = 20;
    this.cameraControls.maxDistance = 350;
    this.cameraControls.update();

    this.scene.userData = { camera: this.camera, controls: this.cameraControls };
    /** @internal @private @type {number|null} */
    this._animationFrameId = null;
    /** @internal @private */
    this._onResize = this.onWindowResize.bind(this);
    this.initLights();
    this.animate();
    window.addEventListener('resize', this._onResize);
  }

  /**
   * Add the default scene lights. Repeated calls add another set.
   * @returns {void}
   */
  initLights() {
    const keyLight = new THREE.DirectionalLight(0xffffff, 5);
    keyLight.position.set(30, 30, -30);
    const fillLight = new THREE.DirectionalLight(0xffffff, 1);
    fillLight.position.set(30, 30, 30);
    this.scene.add(keyLight, fillLight, new THREE.AmbientLight(0xffffff, 1));
  }

  /**
   * Add grid and axis helpers, rotated from the Three.js Y-up helpers into the Z-up view.
   * @returns {void}
   */
  addAxesHelper() {
    const gridHelper = new THREE.GridHelper(100, 9);
    gridHelper.rotation.x = Math.PI / 2;
    const axesHelper = new THREE.AxesHelper(10);
    axesHelper.rotation.x = Math.PI / 2;
    this.scene.add(gridHelper, axesHelper);
  }

  /**
   * Render and schedule the next frame. The constructor starts this loop;
   * callers should not start an additional loop manually.
   * @returns {void}
   */
  animate() {
    if (!this.renderer) return;
    const delta = this.clock.getDelta();
    this.cameraControls.update(delta);

    this._animationFrameId = requestAnimationFrame(this.animate.bind(this));
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Resize the renderer and camera to the current sizing element.
   * @returns {void}
   */
  onWindowResize() {
    if (!this.camera || !this.renderer || !this.parentContainer || !this.container) return;

    const { width, height } = containerSize(this.parentContainer, this.container);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.container.style.width = `${width}px`;
    this.container.style.height = `${height}px`;
  }

  /**
   * Add a scene clone named from the Part name and ID.
   * Mesh geometry/materials are shared with the source; this does not modify the aggregation.
   * @param {import('./part.js').Part} part
   * @returns {void}
   */
  addEntity(part) {
    const mesh = part.geo.clone();
    mesh.name = `${part.name}_${part.id}`;
    this.scene.add(mesh);
  }

  /**
   * Remove the first scene object matching the Part name/ID convention.
   * This does not remove a Part from the aggregation or dispose its shared resources.
   * @param {{name: string, id: number|string|null}} object
   * @returns {void}
   */
  removeEntity(object) {
    const selectedObject = this.scene.getObjectByName(`${object.name}_${object.id}`);
    if (selectedObject) {
      this.scene.remove(selectedObject);
    }
  }

  /**
   * Stop the animation loop, remove the resize listener and dispose controls/renderer.
   * Caller-owned meshes, geometries and materials are not disposed.
   * @returns {void}
   */
  dispose() {
    if (this._animationFrameId !== null) {
      globalThis.cancelAnimationFrame(this._animationFrameId);
      this._animationFrameId = null;
    }
    window.removeEventListener('resize', this._onResize);
    this.cameraControls?.dispose?.();
    this.renderer?.dispose?.();
  }
}

// Sizing-element size in CSS pixels, falling back to the container, at least 1×1.
function containerSize(parentContainer, container) {
  return {
    width: Math.max(parentContainer.clientWidth || container.clientWidth || 1, 1),
    height: Math.max(parentContainer.clientHeight || container.clientHeight || 1, 1),
  };
}
