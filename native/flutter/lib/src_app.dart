import 'dart:ui' show PlatformDispatcher;

import 'package:material_ui/material_ui.dart';
import 'package:suncoast_module_contract/suncoast_module_contract.dart';
import 'package:suncoast_ui/suncoast_ui.dart';

import 'flutter_rum.dart';
import 'module_config.dart';
import 'native_profile.dart';
import 'native_shell.dart';
import 'shell_http.dart';

typedef CompiledModule = ({
  String label,
  Widget Function(ModuleServices services) build,
});

Future<void> runSuncoastApp({
  required NativeProfile profile,
  required Map<String, CompiledModule> modules,
  ThemeData? theme,
  ThemeData? darkTheme,
}) async {
  final startup = Stopwatch()..start();
  WidgetsFlutterBinding.ensureInitialized();
  final shell = NativeShell(profile);
  final auth = shell.resumeSignIn().catchError((Object _) => false);
  final configuration = await readShellJson(
    profile.moduleConfiguration,
    timeout: const Duration(seconds: 2),
  ).catchError((Object _) => null);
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
    WidgetsBinding.instance.addPostFrameCallback((_) {
      startup.stop();
      rum.startup(startup.elapsed);
    });
  }
  runApp(
    SuncoastApp(
      shell: shell,
      profile: profile,
      registeredModules: modules,
      theme: theme,
      darkTheme: darkTheme,
      configuration: configuration,
      rum: rum,
      signInLogo: resolveImages(configuration, profile.host)['sign-in-logo'],
      initiallySignedIn: await auth,
    ),
  );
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
    this.rum,
  });

  final ShellServices shell;
  final bool initiallySignedIn;
  final ConfiguredImage? signInLogo;
  final Object? configuration;
  final NativeProfile profile;
  final Map<String, CompiledModule> registeredModules;
  final ThemeData? theme;
  final ThemeData? darkTheme;
  final FlutterRum? rum;

  @override
  Widget build(BuildContext context) {
    final compiled = registeredModules;
    final modules = resolveModules(configuration, {
      for (final entry in compiled.entries) entry.key: entry.value.label,
    });
    return MaterialApp(
      title: profile.displayName,
      theme: theme ?? suncoastTheme(brightness: Brightness.light),
      darkTheme: darkTheme ?? suncoastTheme(brightness: Brightness.dark),
      home: _Home(
        shell: shell,
        title: profile.displayName,
        modules: modules,
        compiled: compiled,
        initiallySignedIn: initiallySignedIn,
        signInLogo: signInLogo,
        rum: rum,
      ),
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
  });

  final ShellServices shell;
  final bool initiallySignedIn;
  final ConfiguredImage? signInLogo;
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
            ? buildModule == null
                  ? const Center(child: Text('No sections are configured.'))
                  : KeyedSubtree(
                      key: ValueKey(module?.id),
                      child: buildModule(widget.shell),
                    )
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
