import 'dart:io';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'dart:async';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:web_socket_channel/io.dart';
import 'package:url_launcher/url_launcher.dart';
import 'dart:convert';
import 'dart:typed_data';
import 'package:file_picker/file_picker.dart';
import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'client.dart';
part 'workspace.dart';
part 'labels.dart';

void main() => runApp(const ProviderScope(child: Shinka()));
final clientProvider = Provider((ref) => Client());
final language = ValueNotifier('de');
final light = ValueNotifier(false);
String tr(String de, String en) => language.value == 'de' ? de : en;
String money(dynamic value, [String code = 'EUR']) {
  if (value == null) return '—';
  return NumberFormat.simpleCurrency(
    locale: language.value == 'de' ? 'de_DE' : 'en_US',
    name: code,
  ).format(num.parse('$value'));
}

final router = GoRouter(
  routes: [
    GoRoute(path: '/', builder: (_, _) => const Login()),
    GoRoute(path: '/home', builder: (_, _) => const Workspace()),
  ],
);
const accent = Color(0xffa6b8ff);

class Shinka extends StatelessWidget {
  const Shinka({super.key});
  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([language, light]),
    builder: (_, _) {
      final dark = !light.value;
      final colors = ColorScheme.fromSeed(
        seedColor: accent,
        brightness: dark ? Brightness.dark : Brightness.light,
      );
      return MaterialApp.router(
        title: 'Shinka',
        debugShowCheckedModeBanner: false,
        routerConfig: router,
        locale: Locale(language.value),
        supportedLocales: const [Locale('de'), Locale('en')],
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        theme: ThemeData(
          useMaterial3: true,
          colorScheme: dark
              ? colors.copyWith(
                  surface: const Color(0xff111317),
                  primary: accent,
                  onSurface: const Color(0xfff4f5f7),
                )
              : colors,
          scaffoldBackgroundColor: dark ? const Color(0xff090a0c) : null,
          cardTheme: CardThemeData(
            elevation: 0,
            color: dark ? const Color(0xff191c22) : null,
            margin: const EdgeInsets.only(bottom: 12),
          ),
          inputDecorationTheme: const InputDecorationTheme(
            border: OutlineInputBorder(),
          ),
        ),
      );
    },
  );
}

class Login extends ConsumerStatefulWidget {
  const Login({super.key});
  @override
  ConsumerState<Login> createState() => _Login();
}

class _Login extends ConsumerState<Login> {
  final host = TextEditingController(text: 'https://'),
      email = TextEditingController(),
      password = TextEditingController(),
      bootstrap = TextEditingController();
  bool busy = true, register = false, failed = false;
  @override
  void initState() {
    super.initState();
    restore();
  }

  Future<void> restore() async {
    try {
      if (await ref.read(clientProvider).restore() && mounted) {
        context.go('/home');
        return;
      }
    } catch (_) {}
    if (mounted) setState(() => busy = false);
  }

  Future<void> enter(bool demo) async {
    setState(() => busy = true);
    final c = ref.read(clientProvider);
    c.demo = demo;
    try {
      if (!demo) {
        await c.login(host.text, {
          'email': email.text,
          'password': password.text,
          if (register) 'bootstrap': bootstrap.text,
        });
      }
      if (mounted) context.go('/home');
    } catch (_) {
      if (mounted) {
        setState(() {
          busy = false;
          failed = true;
        });
      }
    }
  }

  @override
  void dispose() {
    for (final c in [host, email, password, bootstrap]) {
      c.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 390),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Image.asset('assets/shinka.png', width: 60),
                  const SizedBox(width: 16),
                  const Text(
                    'Shinka',
                    style: TextStyle(fontSize: 36, fontWeight: FontWeight.w700),
                  ),
                  const Spacer(),
                  TextButton(
                    onPressed: () => language.value = tr('en', 'de'),
                    child: Text(tr('EN', 'DE')),
                  ),
                ],
              ),
              const SizedBox(height: 32),
              if (busy)
                const LinearProgressIndicator()
              else ...[
                for (final item in {
                  host: 'Server',
                  email: 'E-Mail',
                  password: tr(
                    'Passwort · ab 12 Zeichen',
                    'Password · 12+ characters',
                  ),
                  if (register) bootstrap: 'Bootstrap token',
                }.entries)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 16),
                    child: TextField(
                      controller: item.key,
                      obscureText:
                          item.key == password || item.key == bootstrap,
                      autocorrect: false,
                      decoration: InputDecoration(labelText: item.value),
                    ),
                  ),
                if (failed)
                  Text(
                    tr(
                      'Verbindung und Zugangsdaten prüfen.',
                      'Check connection and credentials.',
                    ),
                  ),
                FilledButton(
                  onPressed: () => enter(false),
                  child: Text(
                    register
                        ? tr('Konto anlegen', 'Create account')
                        : tr('Anmelden', 'Sign in'),
                  ),
                ),
                TextButton(
                  onPressed: () => setState(() => register = !register),
                  child: Text(
                    register
                        ? tr('Zurück', 'Back')
                        : tr('Ersteinrichtung', 'First setup'),
                  ),
                ),
                OutlinedButton(
                  onPressed: () => enter(true),
                  child: Text(
                    tr('Demo · simulierte Daten', 'Demo · simulated data'),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    ),
  );
}

Widget graph(
  List values, {
  List labels = const [],
  Map<String, String> events = const {},
}) {
  if (values.length < 2) {
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Text(tr('Noch keine Zeitreihe', 'No time series yet')),
    );
  }
  return SizedBox(
    height: 205,
    child: LineChart(
      LineChartData(
        lineTouchData: LineTouchData(
          touchTooltipData: LineTouchTooltipData(
            fitInsideHorizontally: true,
            getTooltipItems: (spots) => spots
                .map(
                  (s) => LineTooltipItem(
                    '${labels.isEmpty ? s.x.toInt() + 1 : labels[s.x.toInt()]}\n${NumberFormat.decimalPattern(language.value).format(s.y)}${events.isEmpty ? '' : events[labels[s.x.toInt()]] ?? ''}',
                    const TextStyle(color: Colors.white),
                  ),
                )
                .toList(),
          ),
        ),
        titlesData: const FlTitlesData(show: false),
        borderData: FlBorderData(show: false),
        gridData: const FlGridData(drawVerticalLine: false),
        lineBarsData: [
          LineChartBarData(
            spots: [
              for (final (i, v) in values.indexed)
                FlSpot(i.toDouble(), double.parse('$v')),
            ],
            barWidth: 3,
            color: accent,
            dotData: FlDotData(
              show: events.isNotEmpty,
              checkToShowDot: (spot, _) =>
                  events.containsKey(labels[spot.x.toInt()]),
            ),
            belowBarData: BarAreaData(
              show: true,
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [
                  accent.withValues(alpha: .28),
                  accent.withValues(alpha: 0),
                ],
              ),
            ),
          ),
        ],
      ),
    ),
  );
}
