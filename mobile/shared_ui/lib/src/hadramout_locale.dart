import 'package:flutter/widgets.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

/// The native Hadramout portals share Arabic Material, Cupertino and widget
/// localization. Flutter's widgets delegate supplies RTL to every route.
const hadramoutLocale = Locale('ar');
const hadramoutSupportedLocales = [hadramoutLocale];
const hadramoutLocalizationDelegates = GlobalMaterialLocalizations.delegates;
