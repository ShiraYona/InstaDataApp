/** תוויות עבריות לקודי מקור מידע — משותפות לכל מסכי ניהול מקורות המידע */

export const SOURCE_TYPE_LABELS: Record<string, string> = {
  TABLE: 'טבלה',
  PROCEDURE: 'שאילתה מחושבת'
};

export const OUTPUT_TYPE_LABELS: Record<string, string> = {
  ROWS: 'רשימת נתונים',
  SCALAR: 'ערך מחושב'
};

export const FILTER_INPUT_TYPES = [
  { value: 'TEXT', label: 'טקסט' },
  { value: 'NUMBER', label: 'מספר' },
  { value: 'DATE', label: 'תאריך' },
  { value: 'LIST', label: 'רשימה' }
];

export const VALUE_SOURCES = [
  { value: 'CATALOG', label: 'קטלוג' },
  { value: 'FIXED', label: 'ערכים קבועים' }
];

/** תווית מתוך רשימת אפשרויות — עבור מסך הצפייה */
export function optionLabel(options: { value: string; label: string }[], value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  return options.find(o => o.value === value)?.label ?? value;
}

export function mapLabel(map: Record<string, string>, value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  return map[value] ?? value;
}
