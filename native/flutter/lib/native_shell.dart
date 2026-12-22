import 'package:suncoast_module_contract/suncoast_module_contract.dart';

import 'graphql_channel.dart';
import 'native_profile.dart';
import 'shell_http.dart';
import 'sign_in_native.dart'
    if (dart.library.js_interop) 'sign_in_web.dart'
    as platform;

abstract interface class ShellServices implements ModuleServices {
  bool get supportsSignIn;
  Future<void> signIn();
  void signOut();
}

final class NativeShell implements ShellServices {
  NativeShell(this.profile);

  final NativeProfile profile;
  GraphqlChannel? _graphql;
  var _generation = 0;

  @override
  bool get supportsSignIn => platform.supportsSignIn(profile);

  @override
  Future<void> signIn() async {
    if (!supportsSignIn) throw StateError('Sign-in is unavailable.');
    signOut();
    final generation = _generation;
    final code = await platform.signIn(profile);
    await _connect(code, generation);
  }

  Future<bool> resumeSignIn() async {
    final code = platform.resumeSignIn(profile);
    if (code == null) return false;
    await _connect(code, _generation);
    return _graphql != null;
  }

  Future<void> _connect(String code, int generation) async {
    if (generation != _generation) return;
    final data = await readShellJson(
      profile.exchange,
      body: {
        'code': code,
        'app_slug': profile.appSlug,
        'request_hasura_claims': true,
      },
    );
    final token = data is Map ? data['access_token'] : null;
    if (token is! String || token.isEmpty) {
      throw StateError('Sign-in exchange returned no credential.');
    }
    if (generation == _generation) {
      _graphql = GraphqlChannel(profile.graphql, token);
    }
  }

  @override
  Future<Map<String, dynamic>> execute(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
    Duration? operationTimeout,
  }) {
    final graphql = _graphql;
    if (graphql == null) {
      return Future.error(const GraphqlFailure(GraphqlError.session));
    }
    return graphql.execute(
      document,
      variables,
      operationName: operationName,
      operationTimeout: operationTimeout,
    );
  }

  @override
  Stream<Map<String, dynamic>> subscribe(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
  }) {
    return _graphql?.subscribe(
          document,
          variables,
          operationName: operationName,
        ) ??
        Stream.error(const GraphqlFailure(GraphqlError.session));
  }

  @override
  void signOut() {
    _generation++;
    _graphql?.close();
    _graphql = null;
  }
}
