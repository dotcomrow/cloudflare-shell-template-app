eval('{{flutter_js}}');
eval('{{flutter_build_config}}');

_flutter.loader.load({
  config: {
    canvasKitBaseUrl: new URL("canvaskit/", document.baseURI).href,
  },
});
