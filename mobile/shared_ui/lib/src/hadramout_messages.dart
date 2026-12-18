/// Shared messages never display a server stack trace, SQL detail or raw response.
String hadramoutApiError(int? status) => switch (status) {
  400 => 'البيانات المدخلة غير صحيحة. تحقق منها وحاول مرة أخرى.',
  401 => 'بيانات الدخول غير صحيحة أو انتهت الجلسة. سجّل الدخول مجددًا.',
  403 => 'العملية غير مسموحة أو خدمة تسجيل الدخول غير مهيأة. راجع المسؤول.',
  404 => 'البيانات أو الخدمة المطلوبة غير موجودة.',
  409 => 'تعارضت العملية مع بيانات أخرى. حدّث الصفحة وحاول مرة أخرى.',
  429 => 'طلبات كثيرة. حاول مرة أخرى بعد قليل.',
  503 => 'الخدمة غير متاحة حاليًا. راجع المسؤول.',
  _ => 'تعذر تنفيذ الطلب. تحقق من الاتصال أو تواصل مع المسؤول.',
};
String hadramoutStatusLabel(String status) => const <String,String>{
  'active':'نشط','inactive':'غير نشط','isolated':'معزول','suspended':'موقوف مؤقتًا',
  'stop':'متوقف','stopped':'متوقف','blocked':'محظور','paid':'مدفوع','pending':'قيد الانتظار',
  'overdue':'متأخر','cancelled':'ملغى','approved':'معتمد','installed':'تم التركيب',
  'rejected':'مرفوض','success':'ناجح','failed':'فشل','completed':'مكتمل','expired':'منتهي',
  'waiting':'لم يستخدم','credited':'تم الإيداع','open':'مفتوح','in_progress':'قيد المعالجة',
  'waiting_customer':'بانتظار المشترك','resolved':'تم الحل','closed':'مغلق',
}[status.toLowerCase()] ?? 'غير محدد';
