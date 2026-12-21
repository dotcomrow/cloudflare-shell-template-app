import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'module_config.dart';
import 'native_profile.dart';
import 'native_shell.dart';
import 'shell_http.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final shell = NativeShell();
  final auth = shell.resumeSignIn().catchError((Object _) => false);
  final fallback = jsonDecode(
    await rootBundle.loadString('config/internal-preview.json'),
  );
  final configuration = await readShellJson(
    NativeProfile.moduleConfiguration,
    timeout: const Duration(seconds: 2),
  ).catchError((Object _) => fallback);
  runApp(
    InternalPreview(
      shell: shell,
      modules: resolveModules(configuration),
      signInLogo: resolveImages(
        configuration,
        NativeProfile.host,
      )['sign-in-logo'],
      initiallySignedIn: await auth,
    ),
  );
}

class InternalPreview extends StatelessWidget {
  const InternalPreview({
    super.key,
    required this.shell,
    this.modules = defaultModules,
    this.initiallySignedIn = false,
    this.signInLogo,
  });

  final ShellServices shell;
  final bool initiallySignedIn;
  final ConfiguredImage? signInLogo;
  final List<ModuleConfig> modules;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Suncoast Internal Preview',
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xff285a70)),
      ),
      home: _Home(
        shell: shell,
        modules: modules,
        initiallySignedIn: initiallySignedIn,
        signInLogo: signInLogo,
      ),
    );
  }
}

class _Home extends StatefulWidget {
  const _Home({
    required this.shell,
    required this.modules,
    required this.initiallySignedIn,
    required this.signInLogo,
  });

  final ShellServices shell;
  final bool initiallySignedIn;
  final ConfiguredImage? signInLogo;
  final List<ModuleConfig> modules;

  @override
  State<_Home> createState() => _HomeState();
}

class _HomeState extends State<_Home> {
  bool _working = false;
  late bool _signedIn = widget.initiallySignedIn;
  String? _signInError;
  int _selected = 0;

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
    final module = modules[_selected];
    return Scaffold(
      appBar: AppBar(
        title: Text(_signedIn ? module.label : 'Internal Preview'),
        actions: [
          if (_signedIn)
            IconButton(
              tooltip: 'Sign out',
              onPressed: _signOut,
              icon: const Icon(Icons.logout),
            ),
        ],
      ),
      bottomNavigationBar: _signedIn && modules.length > 1
          ? NavigationBar(
              selectedIndex: _selected,
              onDestinationSelected: (index) =>
                  setState(() => _selected = index),
              destinations: [
                for (final entry in modules)
                  NavigationDestination(
                    label: entry.label,
                    icon: const Icon(Icons.apps),
                  ),
              ],
            )
          : null,
      body: SafeArea(
        child: _signedIn
            ? switch (module.id) {
                ModuleId.apps => _Apps(load: widget.shell.loadApps),
              }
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

class _Apps extends StatefulWidget {
  const _Apps({required this.load});

  final Future<List<AppRecord>> Function() load;

  @override
  State<_Apps> createState() => _AppsState();
}

class _AppsState extends State<_Apps> {
  late Future<List<AppRecord>> _apps = widget.load();

  Future<void> _refresh() async {
    final next = widget.load();
    setState(() => _apps = next);
    try {
      await next;
    } catch (_) {
      // FutureBuilder presents the error with a retry control.
    }
  }

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: Alignment.topCenter,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 820),
        child: FutureBuilder(
          future: _apps,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const Center(
                child: CircularProgressIndicator(
                  semanticsLabel: 'Loading apps',
                ),
              );
            }
            if (snapshot.hasError) {
              return Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Text('Apps could not be loaded.'),
                    TextButton(onPressed: _refresh, child: const Text('Retry')),
                  ],
                ),
              );
            }
            final apps = snapshot.requireData;
            return RefreshIndicator(
              onRefresh: _refresh,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.all(16),
                children: [
                  Align(
                    alignment: AlignmentDirectional.centerEnd,
                    child: TextButton.icon(
                      onPressed: _refresh,
                      icon: const Icon(Icons.refresh),
                      label: const Text('Refresh'),
                    ),
                  ),
                  if (apps.isEmpty)
                    const ListTile(title: Text('No apps available.')),
                  for (final app in apps)
                    Card(
                      child: ListTile(
                        title: Text(app.name),
                        subtitle: Text('${app.key}\n${app.status}'),
                        isThreeLine: true,
                      ),
                    ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }
}
