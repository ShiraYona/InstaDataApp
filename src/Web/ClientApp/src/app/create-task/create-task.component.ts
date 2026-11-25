import { CommonModule } from '@angular/common';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MessageModule } from 'primeng/message';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import { ConfirmationService } from 'primeng/api';
import { NotificationService } from '../shared/services/notification.service';
import { LookupItemDto, TaskApiService, TaskDto } from '../tasks-control/task-api.service';
import { createSourceView, metricLabel, sourceTypeLabel } from '../tasks-control/task-source';
import { ConfirmDialogModule } from 'primeng/confirmdialog';

export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

export interface Team {
  id: number;
  name: string;
}

export interface Person {
  id: string;
  name: string;
  team: number;
}

type FormKey = keyof FormModel;
type FormErrors = Partial<Record<FormKey, string>>;

interface FormModel {
  title: string;
  description: string;
  team: string;
  assigned: string;
  priority: Priority;
  due: string;
}

const PRIORITY_LABELS: Record<Priority, string> = {
  LOW: 'נמוכה',
  MEDIUM: 'בינונית',
  HIGH: 'גבוהה',
  URGENT: 'דחופה',
};

const CREATE_SPINNER_MS = 2000;
const MAX_TITLE = 150;
const MAX_DESCRIPTION = 2000;
function today(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const val = (k: string) => parts.find((p) => p.type === k)?.value ?? '';
  return `${val('year')}-${val('month')}-${val('day')}`;
}
function datePlus(days: number): string {
  const d = new Date(`${today()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const EMPTY_CREATE_FORM = (): FormModel => ({
  title: '',
  description: '',
  team: '1',
  assigned: '',
  priority: 'MEDIUM',
  due: datePlus(3),
});

@Component({
  selector: 'app-create-task',
  standalone: true,
  imports: [CommonModule, FormsModule, MessageModule, ProgressSpinnerModule, ConfirmDialogModule],
  providers: [ConfirmationService],
  templateUrl: './create-task.component.html',
  styleUrl: './create-task.component.scss',
})
export class CreateTaskComponent implements OnInit {
  private readonly api = inject(TaskApiService);
  private readonly notify = inject(NotificationService);
  private readonly confirmationService = inject(ConfirmationService);
  readonly sourceSystemCode = input<string | null>(null);
  readonly sourceEntityType = input<string | null>(null);
  readonly sourceEntityId = input<string | null>(null);
  readonly metricId = input<number | null>(null);
  readonly sourceView = computed(() =>
    createSourceView({
      sourceSystemCode: this.sourceSystemCode(),
      sourceEntityType: this.sourceEntityType(),
      sourceEntityId: this.sourceEntityId(),
      metricId: this.metricId(),
    }),
  );

  readonly sourceTypeLabel = sourceTypeLabel;
  readonly metricLabel = metricLabel;
  readonly created = output<TaskDto>();
  readonly closed = output<void>();
  readonly form = signal<FormModel | null>(null);
  readonly formErrors = signal<FormErrors>({});
  readonly working = signal(false);
  readonly creating = signal(false);
  private readonly formSnapshot = signal<string | null>(null);
  private readonly teamsSignal = signal<Team[]>([]);
  private readonly peopleSignal = signal<Person[]>([]);
  readonly lookupsLoading = signal(false);

  readonly priorityOptions = (Object.keys(PRIORITY_LABELS) as Priority[]).map((k) => ({
    value: k,
    label: PRIORITY_LABELS[k],
  }));

  get teams(): Team[] {
    return this.teamsSignal();
  }

  private createStartedAt = 0;

  ngOnInit(): void {
    this.form.set(EMPTY_CREATE_FORM());
    this.loadLookups();
  }

  private loadLookups(): void {
    this.lookupsLoading.set(true);
    this.api.getLookups().subscribe({
      next: (l) => {
        const teams: Team[] = l.teams.map((t: LookupItemDto) => ({
          id: Number(t.value),
          name: t.label,
        }));
        const people: Person[] = l.people.map((p: LookupItemDto) => ({
          id: p.value,
          name: p.label,
          team: p.teamID ?? 0,
        }));
        this.teamsSignal.set(teams);
        this.peopleSignal.set(people);
        const current = this.form();
        if (current && teams.length && !teams.some((t) => String(t.id) === current.team)) {
          this.form.set({ ...current, team: String(teams[0].id) });
        }
        this.takeFormSnapshot();
        this.lookupsLoading.set(false);
      },
      error: (err) => {
        console.error('טעינת קטלוגים נכשלה', err);
        this.takeFormSnapshot();
        this.lookupsLoading.set(false);
      },
    });
  }

  workerOptionsForTeam(team: string): { value: string; label: string }[] {
    return this.peopleSignal()
      .filter((p) => p.team === +team)
      .map((p) => ({ value: p.id, label: p.name }));
  }

  updateForm<K extends keyof FormModel>(key: K, value: FormModel[K]): void {
    this.form.update((f) => (f ? { ...f, [key]: value } : f));
    const errors = this.formErrors();
    if (errors[key]) {
      this.formErrors.update((e) => {
        const next = { ...e };
        delete next[key];
        return next;
      });
    }
  }

  onFormTeamChange(team: string | number): void {
    const value = String(team);
    const person = this.peopleSignal().find((p) => p.id === (this.form()?.assigned ?? ''));
    const keepsAssigned = !!person && person.team === +value;
    this.form.update((f) =>
      f ? { ...f, team: value, assigned: keepsAssigned ? f.assigned : '' } : f,
    );
    this.formErrors.update((e) => {
      const next = { ...e };
      delete next.team;
      delete next.assigned;
      return next;
    });
  }
  private takeFormSnapshot(): void {
    const f = this.form();
    this.formSnapshot.set(f ? JSON.stringify(f) : null);
  }

  private hasUnsavedChanges(): boolean {
    const f = this.form();
    if (!f) return false;
    const baseline = this.formSnapshot();
    if (baseline === null) {
      this.takeFormSnapshot();
      return false;
    }
    return JSON.stringify(f) !== baseline;
  }

  /**
   * בדיקת כל שדות הטופס — אותה לוגיקה כמו בשרת (TasksController.Create),
   * כדי שהמשתמש יראה מה לא תקין מתחת לשדה עצמו, בלי המתנה לתשובת השרת.
   * @returns true אם כל השדות תקינים
   */
  private validateForm(f: FormModel): boolean {
    const errors: FormErrors = {};
    const title = f.title.trim();
    const team = +f.team;
    const assigned = f.assigned;
    const due = f.due;

    if (!title) {
      errors.title = 'נושא המשימה הוא שדה חובה';
    } else if (title.length > MAX_TITLE) {
      errors.title = `נושא המשימה ארוך מדי (עד ${MAX_TITLE} תווים)`;
    }

    if (f.description.trim().length > MAX_DESCRIPTION) {
      errors.description = `תיאור המשימה ארוך מדי (עד ${MAX_DESCRIPTION} תווים)`;
    }

    if (!f.team || Number.isNaN(team)) {
      errors.team = 'יש לבחור צוות מטפל';
    }

    if (assigned) {
      const person = this.peopleSignal().find((p) => p.id === assigned);
      if (!person || person.team !== team) {
        errors.assigned = 'העובד שנבחר אינו משויך לצוות שנבחר';
      }
    }

    if (!f.priority) {
      errors.priority = 'יש לבחור עדיפות';
    }

    if (!due) {
      errors.due = 'תאריך יעד הוא שדה חובה';
    } else if (due < today()) {
      errors.due = 'תאריך יעד לא יכול להיות מוקדם מהיום';
    }

    this.formErrors.set(errors);
    return Object.keys(errors).length === 0;
  }

  save(): void {
    if (this.working()) return;
    const f = this.form();
    if (!f) return;

    const title = f.title.trim();
    const description = f.description.trim();

    if (!this.validateForm(f)) return;

    const sys = this.sourceSystemCode()?.trim() || null;
    const entityType = this.sourceEntityType()?.trim() || null;
    const entityId = this.sourceEntityId()?.trim() || null;
    const hasSource = !!(sys || entityType || entityId);
    if (hasSource && !(sys && entityType && entityId)) {
      this.notify.warn('קישור לרשומת מקור מחייב מערכת מקור, סוג ישות ומזהה ישות');
      return;
    }

    this.working.set(true);
    this.creating.set(true);
    this.startCreateSpinner();

    this.api
      .create({
        taskTitle: title,
        taskDescription: description || null,
        teamID: +f.team,
        assignedUserID: f.assigned || null,
        priority: f.priority,
        dueDate: f.due,
        ...(hasSource
          ? {
              sourceSystemCode: sys,
              sourceEntityType: entityType,
              sourceEntityID: entityId,
            }
          : {}),
        metricID: this.metricId(),
      })
      .subscribe({
        next: (created) => {
          this.finishCreate(() => {
            this.formSnapshot.set(null);
            this.form.set(null);
            this.notify.success('המשימה נוצרה בהצלחה');
            this.created.emit(created);
            this.closed.emit();
          });
        },
        error: (err) => {
          this.finishCreate(() => {
            console.error('יצירה נכשלה', err);
            this.notify.errorFromServer(err, 'יצירת המשימה נכשלה');
          });
        },
      });
  }

  private startCreateSpinner(): void {
    this.createStartedAt = Date.now();
  }

  private finishCreate(done: () => void): void {
    const remaining = Math.max(0, CREATE_SPINNER_MS - (Date.now() - this.createStartedAt));
    setTimeout(() => {
      this.creating.set(false);
      this.working.set(false);
      done();
    }, remaining);
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.close();
  }

  close(): void {
    if (!this.hasUnsavedChanges()) {
      this.closed.emit();
      return;
    }
    this.confirmDiscard();
  }

  cancel(): void {
    this.close();
  }

  private confirmDiscard(): void {
    this.confirmationService.confirm({
      header: 'ביטול השינויים',
      message: 'מילאת פרטים בטופס המשימה החדשה. האם לבטל את השינויים ולסגור את החלון?',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'כן, בטל',
      rejectLabel: 'המשך בעריכה',
      acceptButtonStyleClass: 'dm-confirm__accept',
      rejectButtonStyleClass: 'dm-confirm__reject',
      dismissableMask: true,
      accept: () => this.closed.emit(),
    });
  }
}
