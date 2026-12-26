// منطق ألعاب قابل للاختبار بدون اتصال بديسكورد.
const QUIZ = [
  ['ما عاصمة مصر؟', ['القاهرة', 'الجيزة', 'الإسكندرية', 'الأقصر'], 0],
  ['ما أكبر كوكب في المجموعة الشمسية؟', ['زحل', 'المشتري', 'نبتون', 'الأرض'], 1],
  ['كم عدد أيام السنة الكبيسة؟', ['364', '365', '366', '367'], 2],
  ['ما العنصر الكيميائي الذي رمزه O؟', ['الذهب', 'الأكسجين', 'الحديد', 'الفضة'], 1],
  ['من كتب مسرحية هاملت؟', ['تشارلز ديكنز', 'وليام شكسبير', 'فيكتور هوغو', 'تولستوي'], 1],
  ['ما أطول نهر في العالم غالباً؟', ['الأمازون', 'النيل', 'اليانغتسي', 'الميسيسيبي'], 1],
  ['كم لاعباً في فريق كرة القدم داخل الملعب؟', ['9', '10', '11', '12'], 2],
  ['ما عاصمة اليابان؟', ['كيوتو', 'أوساكا', 'طوكيو', 'ناغويا'], 2],
  ['ما وحدة قياس القوة؟', ['الجول', 'الواط', 'النيوتن', 'الباسكال'], 2],
  ['أي قارة تقع فيها صحراء الصحراء الكبرى؟', ['آسيا', 'أفريقيا', 'أستراليا', 'أمريكا الجنوبية'], 1],
  ['كم عدد قارات العالم؟', ['5', '6', '7', '8'], 2],
  ['ما اللغة الأكثر تحدثاً كلغة أم؟', ['الإنجليزية', 'الهندية', 'الماندرين', 'الإسبانية'], 2],
  ['ما أصغر عدد أولي؟', ['0', '1', '2', '3'], 2],
  ['في أي عام هبط الإنسان أول مرة على القمر؟', ['1959', '1965', '1969', '1975'], 2],
  ['ما الغاز الذي تمتصه النباتات من الهواء؟', ['الأكسجين', 'ثاني أكسيد الكربون', 'النيتروجين', 'الهيدروجين'], 1],
  ['ما عاصمة السعودية؟', ['جدة', 'الرياض', 'مكة', 'الدمام'], 1],
  ['كم ضلعاً للمثلث؟', ['2', '3', '4', '5'], 1],
  ['ما أسرع حيوان بري؟', ['الأسد', 'الفهد', 'الحصان', 'الغزال'], 1],
  ['ما اسم أكبر محيط على الأرض؟', ['الأطلسي', 'الهندي', 'الهادئ', 'المتجمد الشمالي'], 2],
  ['من رسم لوحة الموناليزا؟', ['بيكاسو', 'فان غوخ', 'ليوناردو دا فينشي', 'رامبرانت'], 2],
  ['ما ناتج 15 × 4؟', ['45', '50', '60', '75'], 2],
  ['أي عضو يضخ الدم في الجسم؟', ['الكبد', 'القلب', 'الرئة', 'الكلى'], 1],
  ['ما عاصمة فرنسا؟', ['ليون', 'مرسيليا', 'باريس', 'نيس'], 2],
  ['كم دقيقة في ساعتين ونصف؟', ['120', '140', '150', '180'], 2],
  ['ما المعدن السائل في درجة حرارة الغرفة؟', ['الرصاص', 'الزئبق', 'النحاس', 'الألومنيوم'], 1],
  ['أي دولة بنت سور الصين العظيم؟', ['اليابان', 'منغوليا', 'الصين', 'كوريا'], 2],
  ['ما أقرب كوكب إلى الشمس؟', ['الزهرة', 'عطارد', 'المريخ', 'الأرض'], 1],
  ['كم عدد حروف اللغة العربية؟', ['26', '28', '30', '32'], 1],
  ['ما اسم العملية التي تصنع بها النباتات غذاءها؟', ['التنفس', 'البناء الضوئي', 'التخمر', 'النتح'], 1],
  ['أي بحر يفصل بين مصر والسعودية؟', ['المتوسط', 'الأحمر', 'العربي', 'الميت'], 1],
  ['ما أكبر عضو في جسم الإنسان؟', ['القلب', 'الكبد', 'الجلد', 'الرئة'], 2],
  ['كم يساوي جذر 144؟', ['11', '12', '14', '16'], 1],
].map(([q, choices, answer]) => ({ q, choices, answer }));

function shuffle(a, random = Math.random) {
  const out = [...a];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
function quizRound(random = Math.random) {
  const item = QUIZ[Math.floor(random() * QUIZ.length)];
  const choices = shuffle(item.choices.map((text, i) => ({ text, correct: i === item.answer })), random);
  return { q: item.q, choices, answerIndex: choices.findIndex((c) => c.correct) };
}

const RPS = {
  rock: { label: 'حجر', emoji: '🪨', beats: 'scissors' },
  paper: { label: 'ورقة', emoji: '📄', beats: 'rock' },
  scissors: { label: 'مقص', emoji: '✂️', beats: 'paper' },
};
function rpsWinner(a, b) {
  if (!RPS[a] || !RPS[b]) return null;
  if (a === b) return 'draw';
  return RPS[a].beats === b ? 'a' : 'b';
}

const XO_LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
function xoWinner(board) {
  for (const line of XO_LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return { winner: board[a], line };
  }
  return board.every(Boolean) ? { winner: 'draw', line: [] } : null;
}
function xoMove(board, index, mark) {
  if (!Array.isArray(board) || board.length !== 9 || index < 0 || index > 8 || board[index]) return null;
  const next = [...board];
  next[index] = mark;
  return next;
}

function guessHint(secret, guess) {
  if (guess === secret) return 'correct';
  return guess < secret ? 'higher' : 'lower';
}

function tournamentStandings(scores) {
  return Object.entries(scores || {})
    .map(([id, s]) => ({ id, points: Number(s.points ?? s) || 0, wins: Number(s.wins) || 0 }))
    .sort((a, b) => b.points - a.points || b.wins - a.wins || a.id.localeCompare(b.id));
}
function recordTournament(G, result) {
  const store = (G.tournaments ??= { history: [], leaderboard: {} });
  if (!Array.isArray(store.history)) store.history = [];
  if (!store.leaderboard || typeof store.leaderboard !== 'object') store.leaderboard = {};
  store.history.unshift({ at: Date.now(), ...result });
  store.history = store.history.slice(0, 30);
  for (const row of result.standings || []) {
    const rec = (store.leaderboard[row.id] ??= { points: 0, wins: 0, plays: 0 });
    rec.points += row.points || 0;
    rec.plays++;
    if (row.id === result.winnerId) rec.wins++;
  }
  return store;
}

module.exports = { QUIZ, shuffle, quizRound, RPS, rpsWinner, XO_LINES, xoWinner, xoMove, guessHint, tournamentStandings, recordTournament };
