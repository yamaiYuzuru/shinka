import 'package:cryptography/cryptography.dart';
import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:path_provider/path_provider.dart';
import 'package:sembast/sembast_io.dart';
import 'package:uuid/uuid.dart';

typedef Json = Map<String, dynamic>;
const uuid = Uuid();

class Client {
  final cipher = AesGcm.with256bits();
  late SecretKey key;
  Future<String> encrypt(dynamic data, String path) async {
    final box = await cipher.encrypt(
      utf8.encode(jsonEncode(data)),
      secretKey: key,
      aad: utf8.encode(path),
    );
    return base64Encode(box.concatenation());
  }

  Future<dynamic> decrypt(String data, String path) async {
    final box = SecretBox.fromConcatenation(
      base64Decode(data),
      nonceLength: 12,
      macLength: 16,
    );
    return jsonDecode(
      utf8.decode(
        await cipher.decrypt(box, secretKey: key, aad: utf8.encode(path)),
      ),
    );
  }

  final storage = const FlutterSecureStorage();
  final http = Dio(
    BaseOptions(
      connectTimeout: const Duration(seconds: 10),
      receiveTimeout: const Duration(seconds: 25),
      followRedirects: false,
    ),
  );
  String access = '', refresh = '', scope = '';
  bool demo = false, offline = false;
  Database? db;
  final cache = stringMapStoreFactory.store('responses');
  Future<void>? rotation;
  void configure(String host) {
    final uri = Uri.parse(host);
    if (!uri.hasAuthority ||
        uri.userInfo.isNotEmpty ||
        uri.hasQuery ||
        uri.hasFragment ||
        !(uri.scheme == 'https' ||
            (uri.scheme == 'http' &&
                ['localhost', '127.0.0.1'].contains(uri.host)))) {
      throw FormatException('HTTPS');
    }
    http.options.baseUrl = '${uri.origin}/api/v1/';
  }

  Future<void> session(Json data) async {
    access = data['access'];
    refresh = data['refresh'];
    await storage.write(
      key: 'session',
      value: jsonEncode({
        'host': http.options.baseUrl,
        'refresh': refresh,
        'scope': scope,
        'key': base64Encode(await key.extractBytes()),
      }),
    );
  }

  Future<void> rotate() async {
    final response = await http.post(
      'auth/refresh',
      data: {'refresh': refresh},
    );
    await session(response.data['data']);
  }

  Future<bool> restore() async {
    final raw = await storage.read(key: 'session');
    if (raw == null) return false;
    final data = jsonDecode(raw);
    configure(data['host']);
    scope = data['scope'];
    key = SecretKey(base64Decode(data['key']));
    refresh = data['refresh'];
    try {
      await rotate();
    } on DioException catch (e) {
      if (e.response != null) rethrow;
      offline = true;
    }
    return true;
  }

  Future<void> login(String host, Json credentials) async {
    configure(host);
    final method = credentials.containsKey('bootstrap') ? 'register' : 'login';
    final response = await http.post('auth/$method', data: credentials);
    scope = uuid.v4();
    key = await cipher.newSecretKey();
    await session(response.data['data']);
  }

  Future<dynamic> call(
    String path, {
    String method = 'GET',
    dynamic body,
    bool retry = true,
  }) async {
    if (demo) {
      if (method != 'GET') throw StateError('demo');
      return sample[path] ?? [];
    }
    db ??= await databaseFactoryIo.openDatabase(
      '${(await getApplicationSupportDirectory()).path}/cache.db',
    );
    final record = cache.record('$scope/$path');
    try {
      final response = await http.request(
        path,
        data: body,
        options: Options(
          method: method,
          contentType: body is String ? 'text/csv' : Headers.jsonContentType,
          headers: {'Authorization': 'Bearer $access'},
        ),
      );
      offline = false;
      if (response.data is String) return response.data;
      final result = response.data['data'];
      if (method == 'GET') {
        await record.put(db!, {
          'data': await encrypt(result, path),
          'time': DateTime.now().toIso8601String(),
        });
      }
      return result;
    } on DioException catch (e) {
      if (e.response?.statusCode == 401 && retry) {
        await (rotation ??= rotate().whenComplete(() => rotation = null));
        return call(path, method: method, body: body, retry: false);
      }
      if (e.response == null && method == 'GET') {
        final saved = await record.get(db!);
        if (saved != null) {
          offline = true;
          return decrypt(saved['data'] as String, path);
        }
      }
      rethrow;
    }
  }

  Future<void> logout() async {
    if (demo) return;
    try {
      await call('logout', method: 'POST');
    } catch (_) {}
    await storage.delete(key: 'session');
    if (db != null) await cache.delete(db!);
  }
}

const sample = <String, dynamic>{
  'portfolios': [
    {
      'id': 'p',
      'name': 'Morgenrot',
      'base': 'EUR',
      'entries': [
        {
          'id': '1',
          'type': 'deposit',
          'price': '10000',
          'currency': 'EUR',
          'date': '2025-01-02',
        },
        {
          'id': '2',
          'type': 'buy',
          'asset': 'a',
          'quantity': '100',
          'price': '80',
          'currency': 'EUR',
          'date': '2025-01-03',
        },
        {
          'id': '3',
          'type': 'dividend',
          'price': '50',
          'asset': 'a',
          'date': '2025-03-31',
          'currency': 'EUR',
        },
        {
          'id': '4',
          'type': 'dividend',
          'price': '50',
          'asset': 'a',
          'date': '2025-09-30',
          'currency': 'EUR',
        },
      ],
    },
  ],
  'assets': [
    {
      'id': 'a',
      'symbol': 'LUQ',
      'name': 'Lumenquell AG',
      'exchange': 'XETR',
      'currency': 'EUR',
      'sector': 'Optik',
      'country': 'DE',
    },
  ],
  'portfolios/p/valuation': {
    'total': '11720',
    'profit': '1720',
    'cash': '2100',
    'dividends': '100',
    'grossDividends': '100',
    'income': {'2025-03': '50', '2025-09': '50'},
    'annual': {'2025': '100'},
    'dividendGrowth': {},
    'interest': '0',
    'cost': '8000',
    'invested': '10000',
    'holdings': [
      {
        'asset': 'a',
        'units': '100',
        'average': '80',
        'market': '9620',
        'unrealized': '1620',
      },
    ],
  },
  'market-news': [
    {
      'title': 'Fiktives Zentralbank-Ereignis',
      'occurredAt': '2025-12-31T12:00:00Z',
      'category': 'central-bank',
      'severity': 'medium',
      'quality': 'partial',
      'summary': 'Reines Demo-Beispiel, keine echte Meldung.',
      'marketImpact': 'Mögliche Auswirkungen auf Anleihemärkte.',
      'sources': [
        {
          'publisher': 'Fiktive Quelle',
          'url': 'https://example.org/demo',
          'publishedAt': '2025-12-31T12:00:00Z',
          'retrievedAt': '2025-12-31T13:00:00Z',
        },
      ],
    },
  ],
  'snapshots': [forDemo],
  'assets/a/quote': {
    'source': 'Simulation',
    'fetchedAt': '2025-12-31',
    'value': {'price': '96.20', 'currency': 'EUR'},
  },
  'assets/a/history': {
    'source': 'Simulation',
    'fetchedAt': '2025-12-31',
    'value': [
      {'datetime': '2025-01-03', 'close': '80'},
      {'datetime': '2025-05-01', 'close': '87'},
      {'datetime': '2025-12-31', 'close': '96.20'},
    ],
  },
};
const forDemo = {'portfolio': 'p', 'date': '2025-12-31', 'total': '11720'};
