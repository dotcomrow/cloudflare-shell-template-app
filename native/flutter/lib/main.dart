import 'package:material_ui/material_ui.dart';

import 'compiled_modules.dart';
import 'module_config.dart';
import 'native_profile.dart';
import 'native_shell.dart';
import 'shell_http.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final shell = NativeShell();
  final auth = shell.resumeSignIn().catchError((Object _) => false);
  final configuration = await readShellJson(
    NativeProfile.moduleConfiguration,
    timeout: const Duration(seconds: 2),
  ).catchError((Object _) => null);
  runApp(
    SuncoastApp(
      shell: shell,
      configuration: configuration,
      signInLogo: resolveImages(
        configuration,
        NativeProfile.host,
      )['sign-in-logo'],
      initiallySignedIn: await auth,
    ),
  );
}

class SuncoastApp extends StatelessWidget {
  const SuncoastApp({
    super.key,
    required this.shell,
    this.configuration,
    this.moduleFamily = NativeProfile.moduleFamily,
    this.initiallySignedIn = false,
    this.signInLogo,
  });

  final ShellServices shell;
  final bool initiallySignedIn;
  final ConfiguredImage? signInLogo;
  final Object? configuration;
  final String moduleFamily;

  @override
  Widget build(BuildContext context) {
    final compiled =
        moduleFamilies[moduleFamily] ?? const <String, CompiledModule>{};
    final modules = resolveModules(configuration, {
      for (final entry in compiled.entries) entry.key: entry.value.label,
    });
    return MaterialApp(
      title: NativeProfile.displayName,
      theme: _shellTheme(Brightness.light),
      darkTheme: _shellTheme(Brightness.dark),
      home: _Home(
        shell: shell,
        modules: modules,
        compiled: compiled,
        initiallySignedIn: initiallySignedIn,
        signInLogo: signInLogo,
      ),
    );
  }
}

ThemeData _shellTheme(Brightness brightness) {
  final dark = brightness == Brightness.dark;
  final colorScheme = ColorScheme.fromSeed(
    seedColor: const Color(0xff1f5de7),
    brightness: brightness,
    surface: dark ? const Color(0xff0f172a) : Colors.white,
    onSurface: dark ? const Color(0xffe2e8f0) : const Color(0xff0f172a),
    outlineVariant: dark ? const Color(0xff334155) : const Color(0xffd5dcef),
  );
  return ThemeData(
    colorScheme: colorScheme,
    scaffoldBackgroundColor: dark
        ? const Color(0xff070d18)
        : const Color(0xfff5f7fb),
    cardTheme: CardThemeData(
      color: colorScheme.surface,
      elevation: 0,
      shape: RoundedRectangleBorder(
        side: BorderSide(color: colorScheme.outlineVariant),
        borderRadius: BorderRadius.circular(12),
      ),
    ),
  );
}

class _Home extends StatefulWidget {
  const _Home({
    required this.shell,
    required this.modules,
    required this.compiled,
    required this.initiallySignedIn,
    required this.signInLogo,
  });

  final ShellServices shell;
  final bool initiallySignedIn;
  final ConfiguredImage? signInLogo;
  final List<ModuleConfig> modules;
  final Map<String, CompiledModule> compiled;

  @override
  State<_Home> createState() => _HomeState();
}

class _HomeState extends State<_Home> {
  bool _working = false;
  late bool _signedIn = widget.initiallySignedIn;
  String? _signInError;
  int _selected = 0;
  final _scaffold = GlobalKey<ScaffoldState>();

  Future<void> _signIn() async {
    setState(() {
      _working = true;
      _signInError = null;
    });
    try {
      await widget.shell.signIn();
      if (mounted) setState(() => _signedIn = true);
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
        title: Text(
          _signedIn
              ? module?.label ?? NativeProfile.displayName
              : NativeProfile.displayName,
        ),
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
