import 'dart:ui' show PlatformDispatcher;

import 'package:material_ui/material_ui.dart';
import 'package:suncoast_module_contract/device_io.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';
import 'package:suncoast_ui/suncoast_ui.dart';

import 'device_services.dart';
import 'flutter_replay_recorder.dart';
import 'flutter_rum.dart';
import 'module_config.dart';
import 'native_profile.dart';
import 'native_shell.dart';
import 'shell_http.dart';
import 'startup_surface.dart';

typedef CompiledModule = ({
  String label,
  Widget Function(ModuleServices services) build,
});

typedef SignedInContent = Widget Function(
  ModuleServices services,
  Widget child,
);

Future<void> runSuncoastApp({
  required NativeProfile profile,
  required Map<String, CompiledModule> modules,
  ThemeData? theme,
  ThemeData? darkTheme,
  DeviceIntegrations deviceIntegrations = const DeviceIntegrations(),
  bool visualReplayReviewed = false,
  SignedInContent? signedInContent,
}) async {
  final startup = Stopwatch()..start();
  WidgetsFlutterBinding.ensureInitialized();
  final shell = NativeShell(profile);
  final configuration = readShellJson(
    profile.moduleConfiguration,
    timeout: const Duration(seconds: 2),
  ).catchError((Object _) => null);
  final preparation = _prepareApp(shell, profile, configuration, startup);
  runApp(
    SuncoastApp(
      shell: shell,
      profile: profile,
      registeredModules: modules,
      theme: theme,
      darkTheme: darkTheme,
      deviceIntegrations: deviceIntegrations,
      visualReplayReviewed: visualReplayReviewed,
      signedInContent: signedInContent,
      preparation: preparation,
      startupImage: configuration.then((cms) {
        final images = resolveImages(cms, profile.host);
        final branding = images['startup-splash'] ?? images['sign-in-logo'];
        return NetworkImage((branding?.url ?? profile.startupImage).toString());
      }),
    ),
  );
  await preparation;
}

Future<ShellStartupData> _prepareApp(
  NativeShell shell,
  NativeProfile profile,
  Future<Object?> publishedConfiguration,
  Stopwatch startup,
) async {
  final auth = shell.resumeSignIn().catchError((Object _) => false);
  final configuration = await publishedConfiguration;
  final rum = FlutterRum.fromConfiguration(profile, configuration);
  if (rum != null) {
    shell.rum = rum;
    final frameworkError = FlutterError.onError;
    FlutterError.onError = (details) {
      rum.reportError(framework: true);
      frameworkError?.call(details);
    };
    final dispatcher = PlatformDispatcher.instance;
    final runtimeError = dispatcher.onError;
    dispatcher.onError = (error, stack) {
      rum.reportError(framework: false);
      return runtimeError?.call(error, stack) ?? false;
    };
  }
  final signedIn = await auth;
  return ShellStartupData(
    configuration: configuration,
    signedIn: signedIn,
    rum: rum,
    onRevealed: () {
      startup.stop();
      rum?.startup(startup.elapsed);
    },
  );
}

final class ShellStartupData {
  const ShellStartupData({
    this.configuration,
    this.signedIn = false,
    this.rum,
    this.onRevealed,
  });

  final Object? configuration;
  final bool signedIn;
  final FlutterRum? rum;
  final VoidCallback? onRevealed;
}

class SuncoastApp extends StatelessWidget {
  const SuncoastApp({
    super.key,
    required this.shell,
    this.configuration,
    required this.profile,
    required this.registeredModules,
    this.initiallySignedIn = false,
    this.signInLogo,
    this.theme,
    this.darkTheme,
    this.deviceIntegrations = const DeviceIntegrations(),
    this.rum,
    this.visualReplayReviewed = false,
    this.preparation,
    this.startupImage,
    this.signedInContent,
  });

  final ShellServices shell;
  final bool initiallySignedIn;
  final ConfiguredImage? signInLogo;
  final Object? configuration;
  final NativeProfile profile;
  final Map<String, CompiledModule> registeredModules;
  final ThemeData? theme;
  final ThemeData? darkTheme;
  final DeviceIntegrations deviceIntegrations;
  final FlutterRum? rum;
  final bool visualReplayReviewed;
  final Future<ShellStartupData>? preparation;
  final Future<ImageProvider>? startupImage;
  final SignedInContent? signedInContent;

  @override
  Widget build(BuildContext context) {
    return DeviceServicesHost(
      key: ObjectKey(deviceIntegrations),
      integrations: deviceIntegrations,
      child: MaterialApp(
        title: profile.displayName,
        theme: theme ?? suncoastTheme(brightness: Brightness.light),
        darkTheme: darkTheme ?? suncoastTheme(brightness: Brightness.dark),
        builder: (context, child) {
          final app = child ?? const SizedBox.shrink();
          return FutureBuilder<ShellStartupData>(
            future: preparation,
            builder: (context, snapshot) => FlutterReplayRecorder(
              rum: snapshot.data?.rum ?? rum,
              visualReplayReviewed: visualReplayReviewed,
              child: app,
            ),
          );
        },
        home: preparation == null
            ? _home()
            : ShellStartupSurface<ShellStartupData>(
                preparation: preparation!,
                displayName: profile.displayName,
                image: startupImage,
                buildHome: _home,
                onRevealed: (result) => result?.onRevealed?.call(),
              ),
      ),
    );
  }

  Widget _home([ShellStartupData? prepared]) {
    final cms = prepared?.configuration ?? configuration;
    final compiled = registeredModules;
    final modules = resolveModules(cms, {
      for (final entry in compiled.entries) entry.key: entry.value.label,
    });
    return _Home(
      shell: shell,
      title: profile.displayName,
      modules: modules,
      compiled: compiled,
      initiallySignedIn: prepared?.signedIn ?? initiallySignedIn,
      signInLogo:
          signInLogo ?? resolveImages(cms, profile.host)['sign-in-logo'],
      rum: prepared?.rum ?? rum,
      signedInContent: signedInContent,
    );
  }
}

class _Home extends StatefulWidget {
  const _Home({
    required this.shell,
    required this.title,
    required this.modules,
    required this.compiled,
    required this.initiallySignedIn,
    required this.signInLogo,
    required this.rum,
    this.signedInContent,
  });

  final ShellServices shell;
  final bool initiallySignedIn;
  final ConfiguredImage? signInLogo;
  final SignedInContent? signedInContent;
  final String title;
  final List<ModuleConfig> modules;
  final Map<String, CompiledModule> compiled;
  final FlutterRum? rum;

  @override
  State<_Home> createState() => _HomeState();
}

class _HomeState extends State<_Home> {
  bool _working = false;
  late bool _signedIn = widget.initiallySignedIn;
  String? _signInError;
  int _selected = 0;
  final _scaffold = GlobalKey<ScaffoldState>();

  @override
  void initState() {
    super.initState();
    _reportScreen();
  }

  void _reportScreen() => widget.rum?.showScreen(
    _signedIn
        ? widget.modules.elementAtOrNull(_selected)?.id ?? 'home'
        : 'sign-in',
  );

  Future<void> _signIn() async {
    setState(() {
      _working = true;
      _signInError = null;
    });
    try {
      await widget.shell.signIn();
      if (mounted) {
        setState(() => _signedIn = true);
        _reportScreen();
      }
    } catch (_) {
      if (mounted) {
        setState(() => _signInError = 'Sign-in did not complete. Try again.');
      }
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  void _signOut() {
    widget.shell.signOut();
    setState(() {
      _selected = 0;
      _signedIn = false;
    });
    _reportScreen();
  }

  @override
  void dispose() {
    widget.shell.signOut();
    super.dispose();
  }

  Widget _signedInBody(
    ModuleConfig? module,
    Widget Function(ModuleServices)? buildModule,
  ) {
    final child = buildModule == null
        ? const Center(child: Text('No sections are configured.'))
        : KeyedSubtree(
            key: ValueKey(module?.id),
            child: buildModule(widget.shell),
          );
    return widget.signedInContent?.call(widget.shell, child) ?? child;
  }

  @override
  Widget build(BuildContext context) {
    final modules = widget.modules;
    final module = modules.elementAtOrNull(_selected);
    final buildModule = widget.compiled[module?.id]?.build;
    return Scaffold(
      key: _scaffold,
      appBar: AppBar(
        title: Text(_signedIn ? module?.label ?? widget.title : widget.title),
        actions: [
          if (_signedIn)
            IconButton(
              tooltip: 'Sign out',
              onPressed: _signOut,
              icon: const Icon(Icons.logout),
            ),
        ],
      ),
      drawer: _signedIn && modules.length > 1
          ? NavigationDrawer(
              selectedIndex: _selected,
              onDestinationSelected: (index) {
                setState(() => _selected = index);
                _reportScreen();
                _scaffold.currentState?.closeDrawer();
              },
              children: [
                for (final entry in modules)
                  NavigationDrawerDestination(
                    label: Text(entry.label),
                    icon: const Icon(Icons.apps),
                  ),
              ],
            )
          : null,
      body: SafeArea(
        child: _signedIn
            ? _signedInBody(module, buildModule)
            : Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 420),
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (widget.signInLogo case final image?)
                          Image.network(
                            image.url.toString(),
                            height: 72,
                            alignment: AlignmentDirectional.centerStart,
                            fit: BoxFit.contain,
                            semanticLabel: image.alt,
                            excludeFromSemantics: image.alt.isEmpty,
                            errorBuilder: (_, _, _) => const SizedBox.shrink(),
                          ),
                        Text(
                          'Suncoast Systems',
                          style: Theme.of(context).textTheme.headlineSmall,
                        ),
                        const SizedBox(height: 16),
                        if (widget.shell.supportsSignIn)
                          FilledButton(
                            onPressed: _working ? null : _signIn,
                            child: const Text('Continue with Google'),
                          )
                        else
                          const Text('Sign-in is unavailable on this client.'),
                        if (_working)
                          const Padding(
                            padding: EdgeInsets.only(top: 16),
                            child: LinearProgressIndicator(
                              semanticsLabel: 'Signing in',
                            ),
                          ),
                        if (_signInError case final String error)
                          Padding(
                            padding: const EdgeInsets.only(top: 16),
                            child: Semantics(
                              liveRegion: true,
                              child: Text(error),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
      ),
    );
  }
}
