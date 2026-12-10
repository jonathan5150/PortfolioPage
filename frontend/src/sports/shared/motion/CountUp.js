import { useEffect, useRef, useState } from 'react';
import { motionOn } from './motionOn';

// NUMBERS COUNT UP: shows `value` (a number or text such as
// "24.4", ".312", "3/10", "—") counting up to it from zero when it first
// appears, and from the old number when it changes. Only its first number
// moves; the rest ("/10", "%") stays. Plain text when motion is off (motionOn).
const DURATION = 700;
const NUMBER = /^(-?)(\d*\.?\d+)(.*)$/;
const ease = (t) => 1 - (1 - t) ** 3;

const parse = (value) => {
  const m = String(value ?? '').match(NUMBER);
  if (!m) return null;
  const [, sign, digits, rest] = m;
  const decimals = digits.includes('.') ? digits.split('.')[1].length : 0;
  return { number: Number(`${sign}${digits}`), decimals, leadingDot: digits.startsWith('.'), rest };
};

const format = (n, { decimals, leadingDot, rest }) => {
  let text = n.toFixed(decimals);
  if (leadingDot) text = text.replace(/^(-?)0\./, '$1.');
  return `${text}${rest}`;
};

const CountUp = ({ value }) => {
  const target = parse(value);
  const [shown, setShown] = useState(() => (target && motionOn() ? format(0, target) : String(value ?? '')));
  const from = useRef(0);
  useEffect(() => {
    if (!target || !motionOn()) {
      setShown(String(value ?? ''));
      return undefined;
    }
    const start = performance.now();
    const begin = from.current;
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - start) / DURATION);
      setShown(format(begin + (target.number - begin) * ease(t), target));
      if (t < 1) frame = requestAnimationFrame(step);
      else from.current = target.number;
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [String(value)]);
  return shown;
};

export default CountUp;
