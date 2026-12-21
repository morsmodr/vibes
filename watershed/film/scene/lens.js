// Advance numerical samples only. Still studies can change the lens without
// mutating the film rail or asking a second simulator to replay any actions.
export function expose(valley, shot) {
  const { camera, scene, renderer, first, draw, canvas } = valley;
  for (let f = first * 30; f < shot.t * 30; f++) draw(f / 30, false);
  const state = draw(shot.t, false);
  if (shot.eye) {
    camera.position.set(...shot.eye);
    camera.lookAt(...shot.target);
    camera.fov = shot.fov;
  }
  if (shot.study) {
    camera.fov = 40;
    renderer.toneMappingExposure = 1;
  }
  if (shot.eye || shot.study) {
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
  renderer.render(scene, camera);
  return { state, canvas };
}
