import { HTTP_INTERCEPTORS, provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { ApplicationConfig, LOCALE_ID, provideZoneChangeDetection } from '@angular/core';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { definePreset } from '@primeng/themes';
import Aura from '@primeng/themes/aura';
import { MessageService } from 'primeng/api';
import { providePrimeNG } from 'primeng/config';
import { AuthorizeInterceptor } from '../api-authorization/authorize.interceptor';
import { environment } from '../environments/environment';
import { routes } from './app.routes';
import { API_BASE_URL } from './web-api-client';
import { registerLocaleData } from '@angular/common';
import localeHe from '@angular/common/locales/he';

registerLocaleData(localeHe);

export const MyPreset = definePreset(Aura, {
  semantic: {
    primary: {
      50: '#f0f4fa',
      100: '#dbe5f3',
      200: '#b9cbe7',
      300: '#8fadd6',
      400: '#5f88c1',
      500: '#3f6ba8',
      600: '#2f5289',
      700: '#27426e',
      800: '#20355a',
      900: '#1a2b48',
      950: '#101b2e'
    },

    border: {
      radius: {
        sm: '6px',
        md: '8px',
        lg: '10px',
        xl: '14px'
      }
    }
  },
  components: {
    // צבע ריבוע הסימון הנבחר — מגיע מה-preset ולא מ-CSS של הרכיב
    checkbox: {
      checkedBackground: '#2f5d9e',
      checkedHoverBackground: '#274f88',
      checkedBorderColor: '#2f5d9e',
      checkedHoverBorderColor: '#2f5d9e',
      // הסימון (V) לבן על הרקע הכחול
      checkedIconColor: '#ffffff',
      checkedHoverIconColor: '#ffffff'
    }
  }
});

export const appConfig: ApplicationConfig = {
  
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
        provideZoneChangeDetection({ eventCoalescing: true }),
    { provide: LOCALE_ID, useValue: 'he-IL' },
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withInterceptorsFromDi()),
    // כתובת ה-API של הלקוח שנוצר ע"י NSwag (DataCatalogClient וכו')
    { provide: API_BASE_URL, useValue: environment.baseUrl },
    { provide: HTTP_INTERCEPTORS, useClass: AuthorizeInterceptor, multi: true },
    provideAnimationsAsync(),
    MessageService,
    providePrimeNG({
      theme: {
        preset: MyPreset,
        options: {
          darkModeSelector: false
        }
      },
      translation: {
        accept: 'אישור',
        reject: 'ביטול',
        choose: 'בחירה',
        emptyMessage: 'לא נמצאו תוצאות',
        emptyFilterMessage: 'לא נמצאו תוצאות',
        monthNames: ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'],
        monthNamesShort: ['ינו', 'פבר', 'מרץ', 'אפר', 'מאי', 'יונ', 'יול', 'אוג', 'ספט', 'אוק', 'נוב', 'דצמ'],
        dayNamesShort: ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'],
        dayNames: ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'],
        // כפתורי/כיתובי לוח השנה של p-datepicker (תוויות ברירת המחדל באנגלית)
        today: 'היום',
        weekHeader: 'שבוע',
        clear: 'ניקוי',
        // מסכת התאריך המוצגת בשדה — dd.mm.yyyy, כמו בתצוגת "20.11.2026" בטבלה
        dateFormat: 'dd.mm.yy',
        firstDayOfWeek: 0,
      }
    })
  ]
};
