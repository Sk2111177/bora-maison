import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CONFIG, type AppConfig } from './config.js';
import { AcademicsController } from './academics/academics.controller.js';
import { ClassesService } from './academics/classes.service.js';
import { EnrollmentsService } from './academics/enrollments.service.js';
import { StudentsService } from './academics/students.service.js';
import { YearsService } from './academics/years.service.js';
import { AccountingController } from './accounting/accounting.controller.js';
import { AccountingService } from './accounting/accounting.service.js';
import { ExpensesService } from './accounting/expenses.service.js';
import { TreasuryService } from './accounting/treasury.service.js';
import { AccessGuard } from './auth/access.guard.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { FeesService } from './finance/fees.service.js';
import { FinanceController, PublicReceiptController } from './finance/finance.controller.js';
import { PaymentsService } from './finance/payments.service.js';
import { RatesService } from './finance/rates.service.js';
import { AllErrorsFilter } from './common/errors.filter.js';
import { DbService } from './db/db.service.js';
import { HealthController } from './health.controller.js';
import { EmployeesService } from './hr/employees.service.js';
import { HrController } from './hr/hr.controller.js';
import { PayrollService } from './hr/payroll.service.js';
import { GradesService } from './pedagogy/grades.service.js';
import { PedagogyController } from './pedagogy/pedagogy.controller.js';
import { PedagogyService } from './pedagogy/pedagogy.service.js';
import { ReportsService } from './pedagogy/reports.service.js';
import { NotificationsService } from './parents/notifications.service.js';
import { ParentsController } from './parents/parents.controller.js';
import { PortalService } from './parents/portal.service.js';
import { PlatformController } from './platform/platform.controller.js';
import { PlatformService } from './platform/platform.service.js';
import { SchoolController } from './tenant/school.controller.js';
import { SchoolService } from './tenant/school.service.js';
import { StockController } from './stock/stock.controller.js';
import { StockService } from './stock/stock.service.js';
import { OfflineController } from './offline/offline.controller.js';
import { OfflineService } from './offline/offline.service.js';

/**
 * Monolithe modulaire. Chaque phase ajoutera ses modules (élèves, finances,
 * comptabilité, paie...) en réutilisant DbService + AccessGuard.
 */
@Module({})
export class AppModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, AuthController, SchoolController, PlatformController, AcademicsController,
        FinanceController, PublicReceiptController, AccountingController, HrController, PedagogyController,
        ParentsController, StockController, OfflineController],
      providers: [
        { provide: CONFIG, useValue: config },
        DbService,
        AuthService,
        SchoolService,
        PlatformService,
        YearsService,
        ClassesService,
        StudentsService,
        EnrollmentsService,
        RatesService,
        FeesService,
        PaymentsService,
        AccountingService,
        TreasuryService,
        ExpensesService,
        EmployeesService,
        PayrollService,
        PedagogyService,
        GradesService,
        ReportsService,
        PortalService,
        NotificationsService,
        StockService,
        OfflineService,
        { provide: APP_GUARD, useClass: AccessGuard },
        { provide: APP_FILTER, useClass: AllErrorsFilter },
      ],
    };
  }
}
