import 'package:flutter_test/flutter_test.dart';
import 'package:shinka/client.dart';

void main() {
  test('encrypted offline records are bound to their API path', () async {
    final client = Client();
    client.key = await client.cipher.newSecretKey();
    final encrypted = await client.encrypt({'price': '123.45'}, 'assets');
    expect((await client.decrypt(encrypted, 'assets'))['price'], '123.45');
    await expectLater(client.decrypt(encrypted, 'notes'), throwsA(anything));
  });
  test('reject cleartext remote servers and embedded credentials', () {
    final client = Client();
    expect(() => client.configure('http://example.org'), throwsFormatException);
    expect(
      () => client.configure('https://user@example.org'),
      throwsFormatException,
    );
    client.configure('https://example.org');
    expect(client.http.options.baseUrl, 'https://example.org/api/v1/');
  });
}
