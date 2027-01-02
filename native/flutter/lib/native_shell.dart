import 'package:suncoast_module_contract/suncoast_module_contract.dart';

import 'flutter_rum.dart';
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
  FlutterRum? _rum;
  FlutterRumUser? _rumUser;

  FlutterRum? get rum => _rum;
  set rum(FlutterRum? value) {
    _rum = value;
    _rum?.setUser(_rumUser);
  }

  bool get _isShellGraphql =>
      profile.graphql.scheme == 'wss' &&
      profile.graphql.host == profile.host &&
      profile.graphql.path == '/graphql';

  GraphqlChannel? _graphql;
  var _generation = 0;

  @override
  bool get supportsSignIn => platform.supportsSignIn(profile);

  @override
  Future<void> signIn() async {
    if (!supportsSignIn) throw StateError('Sign-in is unavailable.');
    signOut();
    final generation = _generation;
    final authorization = await platform.signIn(profile);
    await _connect(authorization, generation);
  }

  Future<bool> resumeSignIn() async {
    final authorization = platform.resumeSignIn(profile);
    if (authorization == null) return false;
    await _connect(authorization, _generation);
    return _graphql != null;
  }

  Future<void> _connect(
    NativeAuthorization authorization,
    int generation,
  ) async {
    if (generation != _generation) return;
    final data = await readShellJson(
      profile.exchange,
      body: {
        'code': authorization.code,
        if (authorization.codeVerifier case final verifier?)
          'code_verifier': verifier,
        'app_slug': profile.appSlug,
        'request_hasura_claims': true,
      },
    );
    final token = data is Map ? data['access_token'] : null;
    if (token is! String || token.isEmpty) {
      throw StateError('Sign-in exchange returned no credential.');
    }
    if (generation == _generation) {
      _rumUser = FlutterRumUser.fromExchange(data as Map<Object?, Object?>);
      _rum?.setUser(_rumUser);
      _graphql = GraphqlChannel(
        profile.graphql,
        token,
        rumSessionId: _isShellGraphql ? () => rum?.sessionId : null,
        onTrace: _isShellGraphql
            ? (duration, correlation) =>
                  rum?.graphqlTrace(duration, correlation)
            : null,
      );
    }
  }

  @override
  Future<Map<String, dynamic>> execute(
    String document,
    Map<String, dynamic> variables, {
    String? operationName,
    Duration? operationTimeout,
  }) async {
    final graphql = _graphql;
    if (graphql == null) {
      throw const GraphqlFailure(GraphqlError.session);
    }
    final tracker = rum;
    final timing = tracker == null ? null : (Stopwatch()..start());
    var succeeded = false;
    Object? receipt;
    try {
      final result = await graphql.execute(
        document,
        variables,
        operationName: operationName,
        operationTimeout: operationTimeout,
      );
      succeeded = true;
      if (_isShellGraphql) receipt = result['publish_async_request'];
      return result;
    } finally {
      if (timing != null && identical(_graphql, graphql)) {
        timing.stop();
        tracker?.graphqlTiming(
          timing.elapsed,
          succeeded: succeeded,
          receipt: receipt,
        );
      }
    }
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
    _rumUser = null;
    _rum?.setUser(null);
  }
}
