part of 'main.dart';

class Workspace extends ConsumerStatefulWidget {
  const Workspace({super.key});
  @override
  ConsumerState<Workspace> createState() => _Workspace();
}

class _Workspace extends ConsumerState<Workspace> {
  late final Client client = ref.read(clientProvider);
  final feeds = <String, List>{};
  String filter = '', severity = '', mode = 'Full', focus = '';
  final revealed = <String>{};
  IOWebSocketChannel? channel;
  Timer? reconnect;
  StreamSubscription<String>? tokenEvents;
  StreamSubscription<RemoteMessage>? pushEvents;
  Future<void> setupPush({bool enable = false}) async {
    if (!Platform.isAndroid ||
        client.demo ||
        const String.fromEnvironment('FCM_APP_ID').isEmpty) {
      return;
    }
    try {
      if (!enable && await client.storage.read(key: 'push') != client.scope) {
        return;
      }
      if (Firebase.apps.isEmpty) {
        await Firebase.initializeApp(
          options: const FirebaseOptions(
            apiKey: String.fromEnvironment('FCM_API_KEY'),
            appId: String.fromEnvironment('FCM_APP_ID'),
            messagingSenderId: String.fromEnvironment('FCM_SENDER'),
            projectId: String.fromEnvironment('FCM_PROJECT'),
          ),
        );
      }
      final service = FirebaseMessaging.instance;
      if (enable) await service.requestPermission();
      // FCM HTTP v1 targets registration tokens. FID registration is disabled.
      // ignore: deprecated_member_use
      final token = await service.getToken();
      if (token == null || !mounted) return;
      await client.call('device', method: 'PUT', body: {'token': token});
      await client.storage.write(key: 'push', value: client.scope);
      // ignore: deprecated_member_use
      tokenEvents ??= service.onTokenRefresh.listen((token) async {
        try {
          await client.call('device', method: 'PUT', body: {'token': token});
        } catch (_) {}
      });
      pushEvents ??= FirebaseMessaging.onMessageOpenedApp.listen((m) {
        if (mounted) openNotice(m.data);
      });
      final message = await service.getInitialMessage();
      if (message != null && mounted) openNotice(message.data);
    } catch (e) {
      if (enable) error(e);
    }
  }

  final notifications = FlutterLocalNotificationsPlugin();
  @override
  void dispose() {
    tokenEvents?.cancel();
    pushEvents?.cancel();
    reconnect?.cancel();
    channel?.sink.close();
    super.dispose();
  }

  Future<void> connect() async {
    if (client.demo || !mounted) return;
    try {
      await notifications.initialize(
        settings: const InitializationSettings(
          android: AndroidInitializationSettings('@mipmap/ic_launcher'),
          linux: LinuxInitializationSettings(defaultActionName: 'Shinka'),
          windows: WindowsInitializationSettings(
            appName: 'Shinka',
            appUserModelId: 'eu.yuzuru.shinka',
            guid: '0351237a-89c3-4786-a03d-7128b2cd56e9',
          ),
        ),
        onDidReceiveNotificationResponse: (event) {
          if (mounted && event.payload != null) {
            openNotice(jsonDecode(event.payload!));
          }
        },
      );
    } catch (_) {}
    if (!mounted) return;
    final url = client.http.options.baseUrl.replaceFirst('http', 'ws');
    channel = IOWebSocketChannel.connect(
      Uri.parse('${url}events'),
      headers: {'Authorization': 'Bearer ${client.access}'},
    );
    channel!.stream.listen(
      (message) async {
        final data = jsonDecode(message);
        await load();
        try {
          await notifications.show(
            id: message.hashCode & 0x7fffffff,
            title: 'Shinka',
            body: "${data['category']} · ${data['level']}",
            payload: message,
            notificationDetails: const NotificationDetails(
              android: AndroidNotificationDetails('updates', 'Shinka'),
              linux: LinuxNotificationDetails(),
              windows: WindowsNotificationDetails(),
            ),
          );
        } catch (_) {}
      },
      onError: (_) {},
      onDone: () {
        if (mounted) {
          reconnect = Timer(const Duration(seconds: 30), () async {
            if (!mounted) return;
            await load();
            if (!client.offline) connect();
          });
        }
      },
    );
  }

  void openNotice(Json n) {
    if (n['category'] == 'research') {
      setState(() {
        index = 3;
        focus = n['reference'];
        filter = '';
      });
    } else if (n['asset'] != '') {
      openAsset(n['asset']);
    }
  }

  List<Widget> reports() => [
    Wrap(
      children: [
        for (final m in ['Full', 'Assisted', 'Independent'])
          ChoiceChip(
            label: Text(label(m)),
            selected: mode == m,
            onSelected: (_) => setState(() {
              mode = m;
              revealed.clear();
            }),
          ),
      ],
    ),
    TextField(
      onChanged: (v) => setState(() => filter = v.toLowerCase()),
      decoration: InputDecoration(
        labelText: tr('Analyse suchen', 'Search reports'),
      ),
    ),
    if (focus != '')
      action(tr('Alle', 'All'), () => setState(() => focus = '')),
    for (final r in feeds['research'] ?? [])
      if ((focus == '' || r['id'] == focus) &&
          name(r['asset']).toLowerCase().contains(filter))
        reportCard(r),
    if ((feeds['research'] ?? []).isEmpty)
      heading(tr('Keine Berichte', 'No reports')),
  ];
  Widget reportCard(Json r) {
    final ai =
        mode == 'Full' || (mode == 'Assisted' && revealed.contains(r['id']));
    return Card(
      child: ExpansionTile(
        title: Text(name(r['asset'])),
        subtitle: Text(
          "${r['generatedAt']} · Dot · ${r['quality']} ${r['stale'] ? '⚠' : ''}",
        ),
        childrenPadding: const EdgeInsets.all(14),
        children: [
          Text(
            tr(
              'Quellen und Angaben selbst prüfen',
              'Verify sources and claims independently',
            ),
          ),
          for (final n in feeds['notes'] ?? [])
            if (n['asset'] == r['asset']) Text(n['note']),
          if (mode == 'Assisted' && !ai)
            action(
              tr('Eigene Analyse vor Dot', 'Assess before revealing Dot'),
              () async {
                final data = await fields(name(r['asset']), {'note': ''});
                if (data?['note'] == null) return;
                try {
                  await client.call(
                    'notes',
                    method: 'POST',
                    body: {'asset': r['asset'], ...data!},
                  );
                  await load();
                  if (mounted) setState(() => revealed.add(r['id']));
                } catch (e) {
                  error(e);
                }
              },
            ),
          if (ai) ...[
            SelectableText(r['summary']),
            if (r['changes'].isNotEmpty) raw(r['changes']),
          ],
          for (final c in r['claims'])
            if (ai || ['fact', 'calculated'].contains(c['kind']))
              ListTile(
                title: Text(
                  "${c['topic']} · ${c['kind']} · ${c['references']}",
                ),
                subtitle: SelectableText(
                  [
                    c['text'],
                    c['value'],
                    c['unit'],
                  ].whereType<String>().join(' '),
                ),
              ),
          for (final (i, s) in (r['sources'] as List).indexed)
            ListTile(
              leading: Text('[$i]'),
              title: Text(s['url']),
              subtitle: Text("${s['publishedAt']} · ${s['retrievedAt']}"),
              trailing: const Icon(Icons.open_in_new),
              onTap: () => launchUrl(
                Uri.parse(s['url']),
                mode: LaunchMode.externalApplication,
              ),
            ),
        ],
      ),
    );
  }

  List marketNewsItems = [];
  int marketNewsPage = 1;
  bool marketNewsLoading = false, marketNewsError = false;
  String marketNewsCategory = '', marketNewsSeverity = '';

  Future<void> loadMarketNews({int? page}) async {
    if (marketNewsLoading || !mounted) return;
    final next = page ?? marketNewsPage;
    setState(() {
      marketNewsLoading = true;
      marketNewsError = false;
    });
    try {
      final query = Uri(
        queryParameters: {
          'page': '$next',
          'limit': '20',
          if (marketNewsCategory.isNotEmpty) 'category': marketNewsCategory,
          if (marketNewsSeverity.isNotEmpty) 'severity': marketNewsSeverity,
        },
      ).query;
      final rows =
          await client.call(client.demo ? 'market-news' : 'market-news?$query')
              as List;
      if (!mounted) return;
      setState(() {
        marketNewsItems = client.demo
            ? rows
                  .where(
                    (n) =>
                        (marketNewsCategory.isEmpty ||
                            n['category'] == marketNewsCategory) &&
                        (marketNewsSeverity.isEmpty ||
                            n['severity'] == marketNewsSeverity),
                  )
                  .toList()
            : rows;
        marketNewsPage = next;
      });
    } catch (_) {
      if (mounted) setState(() => marketNewsError = true);
    } finally {
      if (mounted) setState(() => marketNewsLoading = false);
    }
  }

  List<Widget> marketNews() => [
    Text(
      tr(
        'Globale Ereignisse unabhängig von deinen Wertpapieren. Dot liefert die Zusammenfassung; Quellen selbst prüfen.',
        'Global events independent of your assets. Dot provides the summary; verify the sources yourself.',
      ),
    ),
    Wrap(
      spacing: 16,
      children: [
        DropdownButton<String>(
          value: marketNewsCategory,
          items: [
            for (final c in [
              '',
              'macro',
              'central-bank',
              'geopolitics',
              'regulation',
              'markets',
              'commodities',
              'currencies',
              'industry',
              'other',
            ])
              DropdownMenuItem(
                value: c,
                child: Text(
                  c.isEmpty ? tr('Alle Themen', 'All topics') : label(c),
                ),
              ),
          ],
          onChanged: marketNewsLoading
              ? null
              : (v) {
                  setState(() => marketNewsCategory = v!);
                  loadMarketNews(page: 1);
                },
        ),
        DropdownButton<String>(
          value: marketNewsSeverity,
          items: [
            for (final level in [
              '',
              'informational',
              'low',
              'medium',
              'high',
              'critical',
            ])
              DropdownMenuItem(
                value: level,
                child: Text(
                  level.isEmpty
                      ? tr('Alle Stufen', 'All severities')
                      : label(level),
                ),
              ),
          ],
          onChanged: marketNewsLoading
              ? null
              : (v) {
                  setState(() => marketNewsSeverity = v!);
                  loadMarketNews(page: 1);
                },
        ),
      ],
    ),
    if (marketNewsLoading) const LinearProgressIndicator(),
    if (marketNewsError) ...[
      Text(
        tr(
          'Marktnachrichten konnten nicht geladen werden. Serverversion und Verbindung prüfen.',
          'Market news could not be loaded. Check server version and connection.',
        ),
      ),
      action(tr('Erneut versuchen', 'Retry'), () => loadMarketNews(page: 1)),
    ] else if (!marketNewsLoading && marketNewsItems.isEmpty)
      heading(tr('Keine Marktnachrichten', 'No market news')),
    if (!marketNewsError)
      for (final n in marketNewsItems)
        Card(
          child: ExpansionTile(
            title: Text(n['title']),
            subtitle: Text(
              "${displayDate(n['occurredAt'])} · ${label(n['category'])} · ${label(n['severity'])}",
            ),
            childrenPadding: const EdgeInsets.all(14),
            expandedCrossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                "Dot · ${label(n['quality'])}${n['stale'] == true ? ' ⚠' : ''}",
              ),
              Text(tr('KI-Zusammenfassung', 'AI summary')),
              SelectableText(n['summary']),
              if (n['marketImpact'] != null) ...[
                Text(
                  tr(
                    'Mögliche Marktauswirkungen (Einschätzung)',
                    'Potential market impact (assessment)',
                  ),
                ),
                SelectableText(n['marketImpact']),
              ],
              for (final s in n['sources'])
                ListTile(
                  title: Text(s['publisher']),
                  subtitle: Text(
                    "${s['url']}\n${s['publishedAt']} · ${s['retrievedAt']}",
                  ),
                  trailing: const Icon(Icons.open_in_new),
                  onTap: () => launchUrl(
                    Uri.parse(s['url']),
                    mode: LaunchMode.externalApplication,
                  ),
                ),
            ],
          ),
        ),
    if (!marketNewsError)
      Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          IconButton(
            tooltip: tr('Vorherige Seite', 'Previous page'),
            onPressed: !marketNewsLoading && marketNewsPage > 1
                ? () => loadMarketNews(page: marketNewsPage - 1)
                : null,
            icon: const Icon(Icons.chevron_left),
          ),
          Text("${tr('Seite', 'Page')} $marketNewsPage"),
          IconButton(
            tooltip: tr('Nächste Seite', 'Next page'),
            onPressed: !marketNewsLoading && marketNewsItems.length == 20
                ? () => loadMarketNews(page: marketNewsPage + 1)
                : null,
            icon: const Icon(Icons.chevron_right),
          ),
        ],
      ),
  ];

  List<Widget> watches() => [
    if (!client.demo)
      action('+ Watchlist', () async {
        final data = await fields('Watchlist', {'name': ''});
        if (data != null) await save('watchlists', {...data, 'assets': []});
      }),
    for (final w in feeds['watchlists'] ?? [])
      Card(
        child: ExpansionTile(
          title: Text(w['name']),
          children: [
            for (final a in assets)
              CheckboxListTile(
                value: w['assets'].contains(a['id']),
                title: Text(a['name']),
                onChanged: (v) {
                  final ids = List.of(w['assets']);
                  if (v == true) {
                    ids.add(a['id']);
                  } else {
                    ids.remove(a['id']);
                  }
                  save("watchlists/${w['id']}", {
                    'assets': ids,
                    'name': w['name'],
                  }, 'PUT');
                },
              ),
          ],
        ),
      ),
    for (final rule in feeds['alerts'] ?? [])
      ListTile(
        title: Text(name(rule['asset'])),
        subtitle: Text(
          "↑ ${rule['above'] ?? '—'} ↓ ${rule['below'] ?? '—'} · ${rule['percent'] ?? '—'} % · ${rule['interval']}",
        ),
        trailing: IconButton(
          onPressed: () => save("alerts/${rule['id']}", {}, 'DELETE'),
          icon: const Icon(Icons.delete_outline),
        ),
      ),
  ];
  List<Widget> tools(String id) => [
    if (!client.demo)
      Wrap(
        spacing: 8,
        children: [
          for (final kind in ['quote', 'fx'])
            action(
              kind == 'quote'
                  ? tr('Kurs erfassen', 'Record price')
                  : tr('Wechselkurs erfassen', 'Record FX'),
              () async {
                final currency = assets.firstWhere(
                  (a) => a['id'] == id,
                )['currency'];
                final data = await fields(
                  kind == 'quote' ? currency : '$currency → $base',
                  {
                    'value': '',
                    'asOf': DateTime.now().toUtc().toIso8601String().substring(
                      0,
                      10,
                    ),
                    'source': '',
                  },
                );
                if (data != null) {
                  await save(
                    kind == 'quote' ? 'assets/$id/quote' : 'fx/$currency/$base',
                    data,
                    'PUT',
                  );
                }
              },
            ),
        ],
      ),

    if (!client.demo)
      Wrap(
        spacing: 8,
        children: [
          action('Dot', () => save('research/$id/request', {})),
          action('+ Alert', () async {
            final data = await fields(
              'Alert',
              {'above': '', 'below': '', 'percent': '', 'interval': 'manual'},
              options: {
                'interval': {
                  for (final interval in [
                    'manual',
                    'hourly',
                    '6h',
                    'daily',
                    'weekly',
                  ])
                    interval: interval,
                },
              },
            );
            if (data != null) await save('alerts', {'asset': id, ...data});
          }),
          action(tr('+ Notiz', '+ Note'), () async {
            final data = await fields(name(id), {
              'note': '',
              'thesis': '',
              'target': '',
              'prediction': '',
            });
            if (data != null) {
              await save('notes', {'asset': id, 'note': '', ...data});
            }
          }),
        ],
      ),
    for (final n in feeds['notes'] ?? [])
      if (n['asset'] == id)
        ListTile(
          title: Text(n['note']),
          subtitle: Text(
            [
              n['thesis'],
              n['target'],
              n['prediction'],
            ].whereType<String>().join(' · '),
          ),
        ),
    for (final r in feeds['research'] ?? [])
      if (r['asset'] == id) reportCard(r),
    for (final n in feeds['news'] ?? [])
      if (n['asset'] == id)
        ListTile(
          title: Text(n['article']['title'] ?? 'News'),
          subtitle: Text("${n['source']} · ${n['at']}"),
        ),
  ];
  List<Widget> notices() => [
    Wrap(
      children: [
        for (final s in [
          '',
          'informational',
          'low',
          'medium',
          'high',
          'critical',
        ])
          ChoiceChip(
            label: Text(s == '' ? tr('Alle', 'All') : s),
            selected: severity == s,
            onSelected: (_) => setState(() => severity = s),
          ),
      ],
    ),
    for (final n in feeds['notifications'] ?? [])
      if (severity == '' || severity == n['level'])
        Card(
          child: ListTile(
            leading: Icon(
              n['read'] ? Icons.drafts_outlined : Icons.mark_email_unread,
            ),
            title: Text("${name(n['asset'])} · ${n['category']}"),
            subtitle: Text("${n['level']} · ${n['createdAt']}"),
            onTap: () async {
              await save("notifications/${n['id']}", {}, 'PUT');
              if (mounted) openNotice(n);
            },
          ),
        ),
  ];
  List<Widget> dividends() => [
    ...simulation(),
    Wrap(
      spacing: 8,
      children: [
        metric(tr('Brutto', 'Gross'), cash(value['grossDividends'])),
        metric(tr('Zinsen', 'Interest'), cash(value['interest'])),
      ],
    ),
    if (value['annual'] != null) ...[
      heading(tr('Jahreserträge', 'Annual income')),
      graph(
        value['annual'].values.toList(),
        labels: value['annual'].keys.toList(),
      ),
      for (final e in value['annual'].entries)
        ListTile(
          title: Text(e.key),
          subtitle: Text('Δ ${percent(value['dividendGrowth'][e.key])}'),
          trailing: Text(cash(e.value)),
        ),
    ],
    heading(tr('Monatserträge', 'Monthly income')),

    metric(tr('Netto', 'Net'), cash(value['dividends'])),
    if (value['income'] != null) ...[
      graph(
        value['income'].values.toList(),
        labels: value['income'].keys.toList(),
      ),
      for (final e in value['income'].entries)
        ListTile(title: Text(e.key), trailing: Text(cash(e.value))),
    ],
    heading(tr('Kalender · angekündigt', 'Calendar · announced')),
    ...calendar(dividendsOnly: true),
    heading(tr('Buchungen', 'Transactions')),
    for (final t in current['entries'] ?? [])
      if (['interest', 'dividend', 'reinvest'].contains(t['type'])) row(t),
  ];
  Future<void> inspect(String route, {String method = 'GET'}) async {
    try {
      final result = await client.call(route, method: method);
      if (!mounted) return;
      await showDialog(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(route),
          content: SingleChildScrollView(child: raw(result)),
        ),
      );
    } catch (e) {
      error(e);
    }
  }

  List<Widget> preferences() => [
    if (!client.demo &&
        Platform.isAndroid &&
        const String.fromEnvironment('FCM_APP_ID').isNotEmpty) ...[
      action('Android Push · On', () => setupPush(enable: true)),
      action('Android Push · Off', () async {
        await tokenEvents?.cancel();
        tokenEvents = null;
        await client.storage.delete(key: 'push');
        await save('device', {'token': null}, 'PUT');
      }),
    ],

    if (!client.demo) ...[
      for (final route in ['users/me', 'providers', 'jobs'])
        action(route, () => inspect(route)),
      action(tr('Dot-Schlüssel ersetzen', 'Rotate Dot key'), () async {
        if (await fields('Dot key reset?', {}) != null) {
          await inspect('dot/key', method: 'POST');
        }
      }),
      action(tr('Meldungen', 'Notifications'), () async {
        final data = await fields('Berlin', {
          'minimum': 'informational',
          'quietStart': '22',
          'quietEnd': '7',
          'cooldown': '60',
          'summary': 'off',
          'newsCategories': '',
          'external': 'false',
        });
        if (data == null) return;
        for (final k in ['quietStart', 'quietEnd', 'cooldown']) {
          data[k] = int.tryParse(data[k] ?? '');
        }
        data['newsCategories'] = (data['newsCategories'] as String? ?? '')
            .split(',')
            .map((v) => v.trim())
            .where((v) => v.isNotEmpty)
            .toList();
        data['external'] = data['external'] == 'true';
        await save('settings', data, 'PUT');
        await notifications
            .resolvePlatformSpecificImplementation<
              AndroidFlutterLocalNotificationsPlugin
            >()
            ?.requestNotificationsPermission();
      }),
    ],
  ];
  Json performance = {};
  List scenarios = [];
  int selectedScenario = 0;
  String percent(dynamic v) => v == null
      ? '—'
      : '${NumberFormat.decimalPatternDigits(locale: language.value, decimalDigits: 2).format(num.parse('$v'))} %';
  List<Widget> returns() => [
    Wrap(
      spacing: 8,
      children: [
        for (final k in ['daily', 'twr', 'xirr', 'netYield', 'yieldOnCost'])
          metric(label(k), percent(performance[k])),
      ],
    ),
    ExpansionTile(
      title: Text(tr('Kennzahlen verstehen', 'Understand returns')),
      children: [
        Text(
          tr(
            'TWR verknüpft die Renditen zwischen Bewertungen. Einzahlungen zählen am Tagesende. XIRR berücksichtigt den Zeitpunkt jeder Zahlung und rechnet auf ein Jahr hoch. Die Nettorendite bezieht Dividenden der letzten 365 Tage auf den Wert der Anlagen, Yield on Cost auf ihre Kosten.',
            'TWR links valuation periods assuming end-of-day flows. XIRR annualizes dated cash flows. Net yield divides trailing 365-day dividends by securities value. Yield on cost uses cost basis.',
          ),
        ),
      ],
    ),
    if (performance['allocations'] != null)
      for (final group in performance['allocations'].entries)
        ExpansionTile(
          title: Text(group.key),
          children: [
            for (final e in group.value.entries)
              ListTile(
                title: Text(e.key),
                subtitle: LinearProgressIndicator(
                  value: (double.parse(e.value) / 100).clamp(0, 1),
                ),
                trailing: Text(percent(e.value)),
              ),
          ],
        ),
  ];
  List<Widget> simulation() => [
    if (!client.demo)
      action(
        tr('Hypothetische Simulation', 'Hypothetical simulation'),
        () async {
          final inputs = await fields(
            tr('Szenario · Jahreswerte in %', 'Scenario · annual rates in %'),
            {
              'capital': '10000',
              'savings': '100',
              'priceReturn': '4',
              'yield': '3',
              'growth': '0',
              'interest': '2',
              'fee': '1',
              'tax': '0',
              'years': '10',
            },
          );
          if (inputs == null) return;
          try {
            final data = await client.call(
              'simulate',
              method: 'POST',
              body: inputs,
            );
            if (mounted) setState(() => scenarios = data['results']);
          } catch (e) {
            error(e);
          }
        },
      ),
    if (scenarios.isNotEmpty) ...[
      heading(
        tr('Hypothetisch · keine Prognose', 'Hypothetical · no forecast'),
      ),
      Text(
        tr(
          'Monatliche Ausschüttung, daher sind sofortige und monatliche Wiederanlage gleich. Kursrendite ohne Dividenden.',
          'Monthly distributions make immediate and monthly reinvestment identical. Price return excludes dividends.',
        ),
      ),
      graph(scenarios[selectedScenario]['history']),
      for (final (i, s) in scenarios.indexed)
        ListTile(
          selected: i == selectedScenario,
          title: Text(label(s['strategy'])),
          subtitle: Text("Cash ${cash(s['cash'])} · Fees ${cash(s['fees'])}"),
          trailing: Text(cash(s['total'])),
          onTap: () => setState(() => selectedScenario = i),
        ),
    ],
  ];
  List<Json> comparison = [];
  String compareKind = 'history';
  List<Widget> compare() => [
    if (assets.length >= 2)
      action(tr('Vergleichen', 'Compare'), () async {
        final data = await fields(
          'A / B',
          {
            'A': assets.first['id'],
            'B': assets.last['id'],
            'metric': 'history',
          },
          options: {
            'A': assetChoices,
            'B': assetChoices,
            'metric': {
              for (final m in ['history', 'fundamentals', 'dividends']) m: m,
            },
          },
        );
        if (data == null) return;
        try {
          final results = <Json>[];
          for (final id in [data['A'], data['B']]) {
            final response = await client.call("assets/$id/${data['metric']}");
            results.add({'name': name(id), ...response});
          }
          if (mounted) {
            setState(() {
              comparison = results;
              compareKind = data['metric'];
            });
          }
        } catch (e) {
          error(e);
        }
      }),
    if (comparison.isNotEmpty)
      SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (final r in comparison)
              SizedBox(
                width: 330,
                child: Column(
                  children: [
                    heading(r['name']),
                    if (compareKind == 'history')
                      Builder(
                        builder: (_) {
                          final sorted = [...r['value']]
                            ..sort(
                              (a, b) => a['datetime'].compareTo(b['datetime']),
                            );
                          return graph(
                            [for (final s in sorted) s['close']],
                            labels: [for (final s in sorted) s['datetime']],
                          );
                        },
                      ),
                    raw(r),
                  ],
                ),
              ),
          ],
        ),
      ),
  ];
  int index = 0;
  bool loading = false;
  List portfolios = [], assets = [], snapshots = [];
  Json current = {}, value = {}, details = {};
  String? selected;
  String get base => current['base'] ?? 'EUR';
  String get path => "portfolios/${current['id']}";
  String cash(dynamic v) => money(v, base);
  String name(dynamic id) =>
      assets.where((a) => a['id'] == id).firstOrNull?['name'] ?? '—';
  @override
  void initState() {
    super.initState();
    setupPush();
    connect();
    load();
  }

  void error(Object e) {
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            tr(
              'Aktion fehlgeschlagen. Eingaben und Verbindung prüfen.',
              'Action failed. Check inputs and connection.',
            ),
          ),
        ),
      );
    }
  }

  Future<void> load() async {
    if (loading) return;
    setState(() => loading = true);
    try {
      portfolios = await client.call('portfolios');
      assets = await client.call('assets');
      for (final kind in [
        'research',
        'watchlists',
        'alerts',
        'calendar',
        'notifications',
        'notes',
        'news',
      ]) {
        feeds[kind] = await client.call(kind);
      }
      current =
          portfolios.where((p) => p['id'] == current['id']).firstOrNull ??
          portfolios.firstOrNull ??
          {};
      if (current.isNotEmpty) {
        value = await client.call('$path/valuation');
        performance = client.demo
            ? {}
            : await client.call("performance/${current['id']}");
        snapshots = (await client.call('snapshots') as List)
            .where((s) => s['portfolio'] == current['id'] && s['total'] != null)
            .toList()
            .reversed
            .toList();
      }
      if (client.demo) {
        snapshots = [
          for (final (i, n) in [
            10000,
            10220,
            9970,
            10420,
            10710,
            10510,
            11340,
            11110,
            10980,
            11420,
            11300,
            11720,
          ].indexed)
            {'date': '2025-${i + 1}', 'total': n},
        ];
      }
    } catch (e) {
      error(e);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<Json?> fields(
    String title,
    Map<String, String> defaults, {
    Map<String, Map<String, String>> options = const {},
  }) async {
    final inputs = defaults.map(
      (k, v) => MapEntry(k, TextEditingController(text: v)),
    );
    return showDialog<Json>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: SizedBox(
          width: 420,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                for (final MapEntry(:key, :value) in inputs.entries)
                  Padding(
                    padding: const EdgeInsets.only(top: 14),
                    child: options.containsKey(key)
                        ? DropdownButtonFormField<String>(
                            isExpanded: true,
                            initialValue: options[key]!.containsKey(value.text)
                                ? value.text
                                : null,
                            decoration: InputDecoration(labelText: label(key)),
                            items: [
                              for (final option in options[key]!.entries)
                                DropdownMenuItem(
                                  value: option.key,
                                  child: Text(option.value),
                                ),
                            ],
                            onChanged: (v) => value.text = v ?? '',
                          )
                        : TextField(
                            controller: value,
                            decoration: InputDecoration(labelText: label(key)),
                          ),
                  ),
              ],
            ),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text(tr('Abbrechen', 'Cancel')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, {
              for (final e in inputs.entries)
                if (e.value.text.trim().isNotEmpty)
                  e.key: normalizeField(e.key, e.value.text.trim()),
            }),
            child: Text(tr('Weiter', 'Continue')),
          ),
        ],
      ),
    );
  }

  Future<void> save(
    String route,
    dynamic body, [
    String method = 'POST',
  ]) async {
    if (body == null) return;
    try {
      await client.call(route, body: body, method: method);
      await load();
    } catch (e) {
      error(e);
    }
  }

  Map<String, String> get assetChoices => {
    for (final a in assets) a['id']: '${a['name']} · ${a['exchange']}',
  };
  Future<void> transaction([Json? tx]) async {
    final types = [
      'deposit',
      'withdrawal',
      'buy',
      'sell',
      'dividend',
      'interest',
      'split',
      'reinvest',
    ];
    final defaults = {
      'type': 'deposit',
      'date': DateTime.now().toUtc().toIso8601String().substring(0, 10),
      'asset': '',
      'quantity': '1',
      'price': '',
      'currency': base,
      'fx': '',
      'fee': '0',
      'tax': '0',
    };
    final edited = await fields(
      tr('Buchung', 'Transaction'),
      {for (final e in defaults.entries) e.key: tx?[e.key] ?? e.value},
      options: {
        'type': {for (final t in types) t: label(t)},
        'asset': {'': '—', ...assetChoices},
      },
    );
    if (edited == null) return;
    if (tx == null) {
      edited['id'] = uuid.v4();
      await save('$path/transactions', edited);
    } else {
      await save('$path/transactions/${tx['id']}', edited, 'PUT');
    }
  }

  Future<void> csv(bool export) async {
    try {
      if (export) {
        final String data = await client.call('$path/csv');
        await FilePicker.saveFile(
          fileName: 'shinka.csv',
          bytes: Uint8List.fromList(utf8.encode(data)),
        );
      } else {
        final files = await FilePicker.pickFiles();
        if (files.isNotEmpty) {
          await save(
            '$path/transactions',
            utf8.decode(await files.first.readAsBytes()),
          );
        }
      }
    } catch (e) {
      error(e);
    }
  }

  Widget heading(String s) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 16),
    child: Text(s, style: Theme.of(context).textTheme.titleLarge),
  );
  Widget metric(String s, String v) => SizedBox(
    width: 194,
    child: Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(s),
            const SizedBox(height: 8),
            SelectableText(v, style: Theme.of(context).textTheme.titleMedium),
          ],
        ),
      ),
    ),
  );
  Widget action(String label, VoidCallback fn) =>
      OutlinedButton(onPressed: fn, child: Text(label));
  List<Widget> overview() => [
    if (current.isNotEmpty) ...[
      Card(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(tr('Gesamtwert', 'Portfolio value')),
              FittedBox(
                child: Text(
                  cash(value['total']),
                  style: const TextStyle(
                    fontSize: 42,
                    fontWeight: FontWeight.w600,
                    letterSpacing: -1,
                  ),
                ),
              ),
              Text(
                '${tr('Ergebnis', 'P&L')}   ${cash(value['profit'])}',
                style: const TextStyle(color: accent),
              ),
              const SizedBox(height: 20),
              graph(
                [for (final s in snapshots) s['total']],
                labels: [for (final s in snapshots) s['date']],
              ),
              if (snapshots.isNotEmpty)
                Text(
                  "${snapshots.first['date']}   —   ${snapshots.last['date']}",
                ),
              if (value['total'] == null)
                Text(
                  tr('Kurs oder Wechselkurs fehlt', 'Missing price or FX rate'),
                ),
            ],
          ),
        ),
      ),
      Wrap(
        spacing: 8,
        children: [
          metric(
            tr('Einzahlungen netto', 'Net deposits'),
            cash(value['invested']),
          ),
          metric(tr('Barbestand', 'Cash'), cash(value['cash'])),
          metric(tr('Dividenden', 'Dividends'), cash(value['dividends'])),
          metric(tr('Zinsen', 'Interest'), cash(value['interest'])),
        ],
      ),
      ...returns(),
      heading(tr('Positionen', 'Holdings')),
      for (final p in value['holdings'] ?? [])
        Card(
          child: ListTile(
            title: Text(name(p['asset'])),
            subtitle: Text(
              "${p['units']} × Ø ${cash(p['average'])}\nΔ ${cash(p['unrealized'])}${markSource(p['asset'])}",
            ),
            trailing: Text(cash(p['market'])),
            onTap: () => openAsset(p['asset']),
          ),
        ),
      if (value['sources']?.isNotEmpty == true)
        ExpansionTile(
          title: Text(tr('Kursquellen · Cache', 'Price sources · cache')),
          children: [raw(value['sources'])],
        ),
    ] else
      Text(
        tr('Lege dein erstes Portfolio an.', 'Create your first portfolio.'),
      ),
  ];
  String markSource(String id) {
    if (client.demo) return '\nSimulation · 31.12.2025';
    final data = value['sources']?[id];
    if (data == null) return '';
    return "\n${data['quote']['source']} · ${data['quote']['value']['asOf']} · Cache ${data['stale'] == true ? '⚠' : ''}";
  }

  Widget raw(dynamic data) => Card(
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: SelectableText(const JsonEncoder.withIndent('  ').convert(data)),
    ),
  );
  void openAsset(String id) {
    setState(() {
      index = 2;
      selected = id;
      details = {};
    });
  }

  String search = '';
  List<Widget> securities() => [
    ...compare(),
    TextField(
      onChanged: (v) => setState(() => search = v.toLowerCase()),
      decoration: const InputDecoration(
        prefixIcon: Icon(Icons.search),
        labelText: 'Name · Symbol · ISIN · WKN',
      ),
    ),
    if (!client.demo)
      action(
        tr('Wertpapier anlegen', 'Add security'),
        () async => save(
          'assets',
          await fields(
            'Asset',
            {
              'name': '',
              'type': 'stock',
              'symbol': '',
              'exchange': '',
              'currency': base,
              'isin': '',
              'wkn': '',
              'country': '',
              'sector': '',
              'alphaSymbol': '',
            },
            options: {
              'type': {'stock': 'Aktie / Stock', 'etf': 'ETF'},
            },
          ),
        ),
      ),
    if (selected != null) ...[
      heading(name(selected)),
      for (final position in value['holdings'] ?? [])
        if (position['asset'] == selected)
          metric(
            tr('Positionswert', 'Position value'),
            cash(position['market']),
          ),
      ...tools(selected!),
      Wrap(
        spacing: 8,
        children: [
          for (final k in [
            'quote',
            'history',
            'fundamentals',
            'etf',
            'dividends',
            'news',
            'earnings',
            'upcoming',
          ])
            action(label(k), () async {
              try {
                final data = await client.call('assets/$selected/$k');
                if (data is! Map) throw StateError('missing');
                setState(() => details = {k: data});
                await load();
              } catch (e) {
                error(e);
              }
            }),
        ],
      ),
      if (details['history'] != null)
        Builder(
          builder: (_) {
            final events = <String, String>{};
            for (final e in current['entries'] ?? []) {
              if (e['asset'] == selected) {
                events[e['date']] = '\n${label(e['type'])}';
              }
            }
            for (final r in feeds['research'] ?? []) {
              if (r['asset'] == selected) {
                events[r['generatedAt'].substring(0, 10)] = '\nDot';
              }
            }
            final sorted = [...details['history']['value']]
              ..sort((a, b) => a['datetime'].compareTo(b['datetime']));
            return graph(
              [for (final s in sorted) s['close']],
              labels: [for (final s in sorted) s['datetime']],
              events: events,
            );
          },
        ),
      for (final quote in details.values) ...[
        if (quote['value'] is Map && quote['value']['price'] != null)
          metric(
            label('quote'),
            money(quote['value']['price'], quote['value']['currency']),
          ),
        Text(
          "${quote['source']} · ${quote['fetchedAt']} · ${quote['timing'] ?? 'Simulation'} ${quote['cached'] == true ? '· Cache' : ''} ${quote['stale'] == true ? '⚠' : ''}",
        ),
        ExpansionTile(
          title: Text(tr('Quelldaten', 'Source data')),
          children: [raw(quote['value'])],
        ),
      ],
      for (final t in current['entries'] ?? [])
        if (t['asset'] == selected) row(t),
    ],
    for (final a in assets)
      if (a.values.join(' ').toLowerCase().contains(search))
        ListTile(
          title: Text(a['name']),
          subtitle: Text(
            "${a['symbol']} · ${a['exchange']} · ${a['currency']}",
          ),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => openAsset(a['id']),
        ),
  ];
  Widget row(Json t) => ListTile(
    title: Text("${label(t['type'])}  ${name(t['asset'])}"),
    subtitle: Text(
      "${displayDate(t['date'])} · ${t['quantity'] ?? 1} × ${money(t['price'], t['currency'])}",
    ),
    onTap: client.demo ? null : () => transaction(t),
    trailing: client.demo
        ? null
        : IconButton(
            icon: const Icon(Icons.delete_outline),
            onPressed: () async {
              if (await fields(
                    tr('Buchung löschen?', 'Delete transaction?'),
                    {},
                  ) !=
                  null) {
                await save("$path/transactions/${t['id']}", {}, 'DELETE');
              }
            },
          ),
  );
  List<Widget> calendar({bool dividendsOnly = false}) => [
    for (final e in feeds['calendar'] ?? [])
      if (!dividendsOnly || e['type'] == 'dividend')
        ListTile(
          title: Text(
            "${name(e['asset'])} · ${displayDate(e['date'])} · ${label(e['type'])}",
          ),
          subtitle: Text("${e['source']} · ${e['fetchedAt']}"),
          trailing: Text("${e['amount'] ?? '—'}"),
        ),
  ];
  List<Widget> page() => switch (index) {
    0 => [
      ...overview(),
      if ((performance['movers'] ?? []).isNotEmpty)
        heading(
          tr(
            'Kurse seit letzter Bewertung',
            'Price moves since last valuation',
          ),
        ),
      for (final m in performance['movers'] ?? [])
        ListTile(
          title: Text(name(m['asset'])),
          subtitle: Text("${m['source']} · ${m['asOf']}"),
          trailing: Text(percent(m['change'])),
          onTap: () => openAsset(m['asset']),
        ),
      ...calendar().take(3),
      for (final r in (feeds['research'] ?? []).take(2)) reportCard(r),
    ],
    1 => [
      if (current.isNotEmpty) ...[
        if (!client.demo)
          Wrap(
            spacing: 8,
            children: [
              action(tr('+ Buchung', '+ Transaction'), transaction),
              action('CSV ↑', () => csv(true)),
              action('CSV ↓', () => csv(false)),
            ],
          ),
        ...overview(),
        heading(tr('Verlauf', 'History')),
        for (final t in (current['entries'] as List).reversed) row(t),
      ],
    ],
    2 => securities(),
    3 => reports(),
    4 => watches(),
    5 => dividends(),
    6 => notices(),
    8 => marketNews(),
    _ => [
      ...preferences(),
      SwitchListTile(
        value: light.value,
        title: Text(tr('Helles Design', 'Light mode')),
        onChanged: (v) => setState(() => light.value = v),
      ),
      action(
        tr('English', 'Deutsch'),
        () => setState(() => language.value = tr('en', 'de')),
      ),
      action(tr('Abmelden', 'Sign out'), () async {
        await client.logout();
        ref.invalidate(clientProvider);
        if (mounted) context.go('/');
      }),
    ],
  };
  @override
  Widget build(BuildContext context) {
    final wide = MediaQuery.sizeOf(context).width >= 760;
    final labels = [
      tr('Übersicht', 'Overview'),
      'Portfolio',
      tr('Werte', 'Assets'),
      'Research',
      'Watchlist',
      tr('Dividenden', 'Dividends'),
      tr('Meldungen', 'Notifications'),
      tr('Einstellungen', 'Settings'),
      tr('Marktnachrichten', 'Market news'),
    ];
    final icons = [
      Icons.space_dashboard_outlined,
      Icons.account_balance_wallet_outlined,
      Icons.show_chart,
      Icons.article_outlined,
      Icons.bookmark_outline,
      Icons.savings_outlined,
      Icons.notifications_outlined,
      Icons.settings_outlined,
      Icons.public,
    ];
    void go(int v) {
      setState(() => index = v);
      if (v == 8) loadMarketNews();
    }

    return Scaffold(
      appBar: AppBar(
        leading: Padding(
          padding: const EdgeInsets.all(9),
          child: Image.asset('assets/shinka.png'),
        ),
        title: Text(client.demo ? 'Shinka · DEMO · Simulation' : 'Shinka'),
        actions: [
          if (client.offline) const Text('Offline'),
          IconButton(
            onPressed: index == 8 ? () => loadMarketNews() : load,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: Row(
        children: [
          if (wide)
            NavigationRail(
              scrollable: true,
              extended: MediaQuery.sizeOf(context).width > 1000,
              selectedIndex: index,
              onDestinationSelected: go,
              destinations: [
                for (final (i, l) in labels.indexed)
                  NavigationRailDestination(
                    icon: Icon(icons[i]),
                    label: Text(l),
                  ),
              ],
            ),
          Expanded(
            child: Align(
              alignment: Alignment.topCenter,
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 950),
                child: ListView(
                  key: ValueKey(index),
                  padding: const EdgeInsets.all(18),
                  children: [
                    if (loading) const LinearProgressIndicator(),
                    Row(
                      children: [
                        Expanded(child: heading(labels[index])),
                        if (index != 8 && current.isNotEmpty)
                          Flexible(
                            child: DropdownButton<String>(
                              isExpanded: true,
                              value: current['id'],
                              items: [
                                for (final p in portfolios)
                                  DropdownMenuItem<String>(
                                    value: p['id'],
                                    child: Text(p['name']),
                                  ),
                              ],
                              onChanged: loading
                                  ? null
                                  : (v) {
                                      current = portfolios.firstWhere(
                                        (p) => p['id'] == v,
                                      );
                                      load();
                                    },
                            ),
                          ),
                        if (index != 8 && !client.demo)
                          IconButton(
                            tooltip: 'Portfolio +',
                            onPressed: () async => save(
                              'portfolios',
                              await fields('Portfolio', {
                                'name': '',
                                'base': 'EUR',
                              }),
                            ),
                            icon: const Icon(Icons.add_circle_outline),
                          ),
                      ],
                    ),
                    ...page(),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
      bottomNavigationBar: wide
          ? null
          : NavigationBar(
              selectedIndex: index > 3 ? 4 : index,
              labelBehavior:
                  NavigationDestinationLabelBehavior.onlyShowSelected,
              onDestinationSelected: (i) async {
                if (i < 4) {
                  go(i);
                  return;
                }
                await showModalBottomSheet(
                  context: context,
                  builder: (ctx) => SafeArea(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        for (int j = 4; j < labels.length; j++)
                          ListTile(
                            leading: Icon(icons[j]),
                            title: Text(labels[j]),
                            onTap: () {
                              Navigator.pop(ctx);
                              go(j);
                            },
                          ),
                      ],
                    ),
                  ),
                );
              },
              destinations: [
                for (final (i, l) in labels.take(4).indexed)
                  NavigationDestination(icon: Icon(icons[i]), label: l),
                NavigationDestination(
                  icon: const Icon(Icons.more_horiz),
                  label: tr('Mehr', 'More'),
                ),
              ],
            ),
    );
  }
}
