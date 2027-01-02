import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shinka/main.dart';

void main() {
  test('German currency', () {
    expect(money('1234.56').replaceAll('\u00a0', ' '), '1.234,56 €');
  });
  testWidgets('open isolated demo and inspect position', (tester) async {
    FlutterSecureStorage.setMockInitialValues({});
    await tester.pumpWidget(const ProviderScope(child: Shinka()));
    await tester.pumpAndSettle();
    await tester.tap(find.textContaining('Demo'));
    await tester.pumpAndSettle();
    expect(find.textContaining('11.720,00'), findsOneWidget);
    await tester.tap(find.byIcon(Icons.show_chart));
    await tester.pumpAndSettle();
    expect(find.text('Lumenquell AG'), findsOneWidget);
    await tester.tap(find.text('Lumenquell AG'));
    await tester.pumpAndSettle();
    expect(find.text('Historie'), findsOneWidget);
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.more_horiz));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Dividenden').last);
    await tester.pumpAndSettle();
    expect(find.text('Jahreserträge'), findsOneWidget);
    await tester.tap(find.byIcon(Icons.more_horiz));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Marktnachrichten').last);
    await tester.pumpAndSettle();
    expect(find.text('Fiktives Zentralbank-Ereignis'), findsOneWidget);
    await tester.tap(find.text('Fiktives Zentralbank-Ereignis'));
    await tester.pumpAndSettle();
    expect(
      find.text('Reines Demo-Beispiel, keine echte Meldung.'),
      findsOneWidget,
    );
    expect(find.text('Fiktive Quelle'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
