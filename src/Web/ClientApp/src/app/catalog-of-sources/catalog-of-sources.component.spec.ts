import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';

import { CatalogOfSourcesComponent } from './catalog-of-sources.component';

describe('CatalogOfSourcesComponent', () => {
  let component: CatalogOfSourcesComponent;
  let fixture: ComponentFixture<CatalogOfSourcesComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CatalogOfSourcesComponent],
      // הקומפוננטה שולפת את הקטלוג בטעינה — דורשת HttpClient
      providers: [provideHttpClient(), provideHttpClientTesting()]
    })
    .compileComponents();

    fixture = TestBed.createComponent(CatalogOfSourcesComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
