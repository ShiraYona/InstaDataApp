/**
 * שדות המקור של משימה (סעיף 7.2.3) — תצוגת קריאה-בלבד.
 *
 * SourceType, SourceSystemCode, SourceEntityType, SourceEntityID, SourceURL
 * ו-MetricID נקבעים על ידי המערכת ואינם ניתנים לעריכה בטופס:
 *   • בצד השרת Create גוזר את SourceType (MANUAL / EXTERNAL) לפי קיום קישור המקור,
 *     ו-Update כלל אינו מקבל שדות מקור.
 *   לכן בטופס הם מוצגים בלבד — בעריכה לפי הרשומה, וביצירה לפי הקלט שקישר לטופס.
 */

/** שדות המקור כפי שמוצגים בטופס — null כשהשדה ריק */
export interface TaskSourceView {
  sourceType: string | null;
  sourceSystemCode: string | null;
  sourceEntityType: string | null;
  sourceEntityID: string | null;
  sourceURL: string | null;
  metricID: number | null;
}

const EMPTY_SOURCE: TaskSourceView = {
  sourceType: null,
  sourceSystemCode: null,
  sourceEntityType: null,
  sourceEntityID: null,
  sourceURL: null,
  metricID: null,
};

/** מחרוזת "נקייה": רווחים בלבד נחשבים ריק */
function text(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed || null;
}

/**
 * מקור הרשומה — כמו ב-TasksController: אם יש ולו אחד משדות הקישור,
 * המקור EXTERNAL, אחרת MANUAL.
 */
export function deriveSourceType(
  systemCode: string | null | undefined,
  entityType: string | null | undefined,
  entityId: string | null | undefined,
): string {
  return text(systemCode) || text(entityType) || text(entityId) ? 'EXTERNAL' : 'MANUAL';
}

/** שדות המקור של רשומה קיימת (עריכה / פרטים) */
export function sourceViewOf(task: {
  sourceType?: string | null;
  sourceSystemCode?: string | null;
  sourceEntityType?: string | null;
  sourceEntityID?: string | null;
  sourceURL?: string | null;
  metricID?: number | null;
}): TaskSourceView {
  return {
    sourceType: text(task.sourceType),
    sourceSystemCode: text(task.sourceSystemCode),
    sourceEntityType: text(task.sourceEntityType),
    sourceEntityID: text(task.sourceEntityID),
    sourceURL: text(task.sourceURL),
    metricID: task.metricID ?? null,
  };
}

/** שדות המקור של משימה חדשה — נגזרים מהקלט שקישר לטופס היצירה */
export function createSourceView(input: {
  sourceSystemCode?: string | null;
  sourceEntityType?: string | null;
  sourceEntityId?: string | null;
  metricId?: number | null;
}): TaskSourceView {
  const sys = text(input.sourceSystemCode);
  const entityType = text(input.sourceEntityType);
  const entityId = text(input.sourceEntityId);
  return {
    ...EMPTY_SOURCE,
    sourceType: deriveSourceType(sys, entityType, entityId),
    sourceSystemCode: sys,
    sourceEntityType: entityType,
    sourceEntityID: entityId,
    metricID: input.metricId ?? null,
  };
}

/** תווית קריאה ל-SourceType */
export function sourceTypeLabel(sourceType: string | null): string {
  switch (sourceType) {
    case 'MANUAL':
      return 'ידני';
    case 'EXTERNAL':
      return 'מקושר לרשומת מקור';
    default:
      return '';
  }
}

/** תווית ל-MetricID — אין כרגע רשימת נתונים זמינה לטופס, לכן מוצג המזהה */
export function metricLabel(metricID: number | null): string {
  return metricID == null ? '' : `נתון #${metricID}`;
}
