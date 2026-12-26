function fmt(level, scope, args) {
  const msg = args.map((a) => (a instanceof Error ? a.stack || a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  return `[${new Date().toISOString()}] [${level}] [${scope}] ${msg}`;
}
module.exports = {
  info: (scope, ...a) => console.log(fmt('INFO', scope, a)),
  warn: (scope, ...a) => console.warn(fmt('WARN', scope, a)),
  error: (scope, ...a) => console.error(fmt('ERROR', scope, a)),
  // للاستخدام في .catch بدل الصمت: .catch(logger.catch('scope'))
  catch: (scope) => (e) => console.error(fmt('ERROR', scope, [e])),
};
