/** The part of JSON Schema that our tools use. */
export interface Schema {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';
  description?: string;
  properties?: Record<string, Schema>;
  required?: readonly string[];
  additionalProperties?: boolean | Schema;
  items?: Schema;
  minItems?: number;
  maxItems?: number;
  maxLength?: number;
  enum?: readonly unknown[];
  anyOf?: readonly Schema[];
  minimum?: number;
  maximum?: number;
  default?: unknown;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const IS: Record<NonNullable<Schema['type']>, (v: unknown) => boolean> = {
  object: isObject,
  array: Array.isArray,
  string: (v) => typeof v === 'string',
  number: (v) => typeof v === 'number' && Number.isFinite(v),
  integer: Number.isInteger,
  boolean: (v) => typeof v === 'boolean',
  null: (v) => v === null,
};

/** What is wrong with a value, in words that the model can act on. Undefined: it fits. */
export function misfit(value: unknown, schema: Schema, at = ''): string | undefined {
  const name = at ? `"${at}"` : 'the input';
  if (schema.anyOf) {
    const wrong = schema.anyOf.map((s) => misfit(value, s, at));
    if (wrong.includes(undefined)) return undefined;
    // The kind that was meant tells more than "none of them".
    const near = schema.anyOf.findIndex((s) => s.type && IS[s.type](value));
    return wrong[Math.max(0, near)];
  }
  if (schema.type && !IS[schema.type](value)) return `${name} has to be of type ${schema.type}`;
  if (schema.enum && !schema.enum.includes(value)) return `${name} has to be one of ${schema.enum.map((v) => JSON.stringify(v)).join(', ')}`;
  if (typeof value === 'string' && value.length > (schema.maxLength ?? Infinity)) return `${name} has to have ${schema.maxLength} letters at most`;
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) return `${name} has to be ${schema.minimum} or more`;
    if (schema.maximum !== undefined && value > schema.maximum) return `${name} has to be ${schema.maximum} or less`;
  }
  if (Array.isArray(value)) {
    const { minItems = 0, maxItems = Infinity, items } = schema;
    if (value.length < minItems || value.length > maxItems) return `${name} has to have ${maxItems === Infinity ? `${minItems} entries or more` : minItems === maxItems ? `${minItems} entries` : `${minItems} to ${maxItems} entries`}`;
    for (const [i, v] of value.entries()) {
      const wrong = items && misfit(v, items, `${at}[${i}]`);
      if (wrong) return wrong;
    }
  }
  if (isObject(value)) {
    const { properties = {}, required = [], additionalProperties: more = true } = schema;
    const missing = required.find((key) => !Object.hasOwn(value, key));
    if (missing !== undefined) return `"${at ? `${at}.` : ''}${missing}" is missing`;
    for (const [key, v] of Object.entries(value)) {
      const own = Object.hasOwn(properties, key) ? properties[key] : more;
      if (own === false) return `"${at ? `${at}.` : ''}${key}" is not known. Known are: ${Object.keys(properties).join(', ') || 'none'}`;
      const wrong = typeof own === 'object' ? misfit(v, own, at ? `${at}.${key}` : key) : undefined;
      if (wrong) return wrong;
    }
  }
  return undefined;
}
