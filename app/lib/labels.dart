part of 'main.dart';

String label(String key) {
  const de = {
    'name': 'Name',
    'base': 'Basiswährung',
    'deposit': 'Einzahlung',
    'withdrawal': 'Auszahlung',
    'buy': 'Kauf',
    'sell': 'Verkauf',
    'dividend': 'Dividende',
    'interest': 'Zinsen',
    'split': 'Aktiensplit',
    'reinvest': 'Wiederanlage',
    'type': 'Typ',
    'date': 'Datum (JJJJ-MM-TT)',
    'quantity': 'Stück / Splitfaktor',
    'price': 'Stückpreis / Bruttobetrag',
    'fee': 'Gebühr',
    'tax': 'Steuer',
    'currency': 'Währung',
    'fx': 'Wechselkurs zur Basis',
    'asset': 'Wertpapier',
    'symbol': 'Symbol',
    'country': 'Land',
    'sector': 'Branche',
    'exchange': 'Börse',
    'isin': 'ISIN',
    'wkn': 'WKN',
    'alphaSymbol': 'Alpha-Vantage-Symbol',
    'above': 'Obergrenze',
    'below': 'Untergrenze',
    'interval': 'Intervall',
    'note': 'Notiz',
    'thesis': 'These',
    'target': 'Kursziel',
    'prediction': 'Prognose',
    'value': 'Wert',
    'asOf': 'Stand (JJJJ-MM-TT)',
    'source': 'Quelle',
    'capital': 'Startkapital',
    'savings': 'Monatliche Sparrate',
    'priceReturn': 'Kursrendite',
    'yield': 'Dividendenrendite',
    'growth': 'Dividendenwachstum',
    'years': 'Jahre',
    'daily': 'Heute',
    'xirr': 'XIRR',
    'twr': 'TWR',
    'netYield': 'Nettorendite',
    'yieldOnCost': 'Einstandsrendite',
    'Full': 'Volle KI',
    'Assisted': 'Unterstützt',
    'Independent': 'Unabhängig',
    'quote': 'Kurs',
    'history': 'Historie',
    'fundamentals': 'Kennzahlen',
    'dividends': 'Dividenden',
    'earnings': 'Ergebnisse',
    'news': 'Nachrichten',
    'minimum': 'Mindeststufe',
    'quietStart': 'Ruhezeit ab',
    'quietEnd': 'Ruhezeit bis',
    'cooldown': 'Pause (Minuten)',
    'summary': 'Zusammenfassung',
    'external': 'Externe Meldungen (true/false)',
    'immediate': 'Sofort',
    'monthly': 'Monatlich',
    'quarterly': 'Vierteljährlich',
    'annual': 'Jährlich',
    'cash': 'Bar halten',
  };
  return tr(de[key] ?? key, key);
}

String displayDate(String date) {
  final parsed = DateTime.tryParse(date);
  if (parsed == null) return date;
  return DateFormat(tr('dd.MM.yyyy', 'yyyy-MM-dd')).format(parsed);
}

String normalizeField(String key, String text) {
  if (const {
        'quantity',
        'price',
        'fee',
        'tax',
        'fx',
        'above',
        'below',
        'percent',
        'target',
        'value',
        'capital',
        'savings',
        'priceReturn',
        'yield',
        'growth',
        'interest',
      }.contains(key) &&
      RegExp(r'^-?\d+,\d+$').hasMatch(text)) {
    return text.replaceFirst(',', '.');
  }
  return text;
}
