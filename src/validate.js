import { badRequest } from './http.js';

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;

/**
 * Tiny schema validator. Each rule: { type: 'string'|'email'|'int'|'enum'|'bool'|'color',
 * required, min, max, values, trim }.
 * Returns a clean object containing only declared keys; throws 400 with field errors.
 */
export function validate(input, schema) {
  const out = {};
  const errors = {};
  for (const [key, rule] of Object.entries(schema)) {
    let v = input?.[key];
    if (typeof v === 'string' && rule.type !== 'password') v = v.trim();
    const empty = v === undefined || v === null || v === '';
    if (empty) {
      if (rule.required) errors[key] = `${rule.label || key} is required`;
      else if (v !== undefined) out[key] = null;
      continue;
    }
    switch (rule.type) {
      case 'string':
      case 'password':
        if (typeof v !== 'string') { errors[key] = `${rule.label || key} must be text`; break; }
        if (rule.min && v.length < rule.min) { errors[key] = `${rule.label || key} must be at least ${rule.min} characters`; break; }
        if (rule.max && v.length > rule.max) { errors[key] = `${rule.label || key} must be at most ${rule.max} characters`; break; }
        out[key] = v;
        break;
      case 'email':
        if (typeof v !== 'string' || v.length > 254 || !EMAIL_RE.test(v)) { errors[key] = 'Enter a valid email address'; break; }
        out[key] = v.toLowerCase();
        break;
      case 'int': {
        const n = Number(v);
        if (!Number.isInteger(n)) { errors[key] = `${rule.label || key} must be a whole number`; break; }
        if (rule.min !== undefined && n < rule.min) { errors[key] = `${rule.label || key} must be ≥ ${rule.min}`; break; }
        if (rule.max !== undefined && n > rule.max) { errors[key] = `${rule.label || key} must be ≤ ${rule.max}`; break; }
        out[key] = n;
        break;
      }
      case 'enum':
        if (!rule.values.includes(v)) { errors[key] = `${rule.label || key} must be one of: ${rule.values.join(', ')}`; break; }
        out[key] = v;
        break;
      case 'bool':
        out[key] = v === true || v === 'true' || v === 1;
        break;
      case 'color':
        if (typeof v !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v)) { errors[key] = 'Use a hex color like #4f46e5'; break; }
        out[key] = v.toLowerCase();
        break;
      default:
        out[key] = v;
    }
  }
  if (Object.keys(errors).length) {
    throw badRequest(Object.values(errors)[0], errors);
  }
  return out;
}

export function slugify(text) {
  return (
    String(text)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'workspace'
  );
}
