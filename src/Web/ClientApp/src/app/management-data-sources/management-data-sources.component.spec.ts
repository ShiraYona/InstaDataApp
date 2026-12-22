import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ManagementDataSourcesComponent } from './management-data-sources.component';

describe('ManagementDataSourcesComponent', () => {
  let component: ManagementDataSourcesComponent;
  let fixture: ComponentFixture<ManagementDataSourcesComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ManagementDataSourcesComponent]
    })
    .compileComponents();

    fixture = TestBed.createComponent(ManagementDataSourcesComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
