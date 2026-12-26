// إعدادات داخلية ثابتة (ما تحتاج تعدلها)
module.exports = {
  ownerIds: [],            // ملاك إضافيين للبوت (آيديات) — مالك السيرفر له الصلاحية دائماً
  guildId: '',             // فاضي = تسجيل الأوامر عالمياً
  prefix: '$',
  helpPrefix: '-',
  botName: process.env.BOT_NAME || 'Xyron Bot', // يمكن تغييره من متغير البيئة BOT_NAME أو من هنا
  status: '-help',
  embedColor: 0x8E2B2B,
  mutedRoleName: 'Muted',
  serverTagText: '',
  protectionWhitelist: [],
  nadekoDeleteAfter: 3000,
};
