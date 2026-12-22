// Safe calculator: tokenise, shunting-yard to RPN, evaluate. Never eval/Function.
const BIN = {
  '+': { p: 1, f: (a, b) => a + b },
  '-': { p: 1, f: (a, b) => a - b },
  '*': { p: 2, f: (a, b) => a * b },
  '/': { p: 2, f: (a, b) => a / b },
  '%': { p: 2, f: (a, b) => a % b },
  '^': { p: 4, f: (a, b) => a ** b, right: true },
};
const UN = { neg: { p: 3, f: (a) => -a }, sqrt: { p: 5, f: Math.sqrt } };

function tokenize(s) {
  const re = /\s*(?:(\d+(?:\.\d*)?|\.\d+)|(sqrt)(?=\s*\()|([-+*/^%()x×]))/y;
  const out = [];
  re.lastIndex = 0;
  while (re.lastIndex < s.length) {
    const start = re.lastIndex;
    const m = re.exec(s);
    if (!m) return /^\s*$/.test(s.slice(start)) ? out : null;
    if (m[1]) out.push(Number(m[1]));
    else if (m[2]) out.push('sqrt');
    else out.push(m[3] === 'x' || m[3] === '×' ? '*' : m[3]);
  }
  return out;
}

export function evaluate(expr) {
  const toks = tokenize(String(expr).trim().toLowerCase());
  if (!toks || !toks.length) return null;
  const out = [], ops = [];
  let prevValue = false; // was the last token a value (number or ')')?
  const top = () => ops[ops.length - 1];
  for (const t of toks) {
    if (typeof t === 'number') {
      if (prevValue) return null;
      out.push(t); prevValue = true;
    } else if (t === 'sqrt' || (t === '-' && !prevValue)) {
      if (prevValue) return null;
      ops.push(t === '-' ? 'neg' : 'sqrt');
    } else if (t === '(') {
      if (prevValue) return null;
      ops.push('(');
    } else if (t === ')') {
      if (!prevValue) return null;
      while (ops.length && top() !== '(') out.push(ops.pop());
      if (!ops.length) return null;
      ops.pop();
      if (top() === 'sqrt') out.push(ops.pop());
    } else {
      if (!prevValue) return null;
      const o = BIN[t];
      while (ops.length && top() !== '(') {
        const q = BIN[top()] || UN[top()];
        if (q.p > o.p || (q.p === o.p && !o.right)) out.push(ops.pop()); else break;
      }
      ops.push(t); prevValue = false;
    }
  }
  if (!prevValue) return null;
  while (ops.length) { const o = ops.pop(); if (o === '(') return null; out.push(o); }

  const st = [];
  for (const t of out) {
    if (typeof t === 'number') st.push(t);
    else if (UN[t]) { if (!st.length) return null; st.push(UN[t].f(st.pop())); }
    else { if (st.length < 2) return null; const b = st.pop(); st.push(BIN[t].f(st.pop(), b)); }
  }
  return st.length === 1 && Number.isFinite(st[0]) ? st[0] : null;
}
