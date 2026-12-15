import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { RequestContext } from '../common/context.js';
import { Ctx, RequirePermission, TenantScope } from '../common/decorators.js';
import { parse, zDate, zOptText, zUuid } from '../common/validation.js';
import { GradesService } from './grades.service.js';
import { PedagogyService } from './pedagogy.service.js';
import { ReportsService } from './reports.service.js';

const Reason = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const zCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/, 'Code : lettres majuscules, chiffres, _ -');
/** Maximum : nombre positif à deux décimales au plus. */
const zMax = (limit: number) => z.number().positive().max(limit).refine((v) => Math.round(v * 100) === v * 100, 'Deux décimales au plus');

const SubjectSchema = z.object({
  code: zCode,
  name: z.string().trim().min(2).max(80),
  domain: zOptText(80),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  isActive: z.boolean().optional(),
}).strict();
const PeriodSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,6}$/),
  name: z.string().trim().min(2).max(60),
  kind: z.enum(['period', 'exam']),
  termNo: z.number().int().min(1).max(4),
  startsOn: zDate.nullable().optional(),
  endsOn: zDate.nullable().optional(),
}).strict();
const SchemeSchema = z.object({
  academicYearId: zUuid,
  name: z.string().trim().min(2).max(80),
  termLabel: z.enum(['Trimestre', 'Semestre', 'Période']),
  periods: z.array(PeriodSchema).min(1).max(30),
}).strict();
const CourseSchema = z.object({
  classId: zUuid,
  subjectId: zUuid,
  maxPeriod: zMax(1000),
  maxExam: zMax(2000).nullable().optional(),
  teacherMembershipId: zUuid.nullable().optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
}).strict();
const CourseBulkSchema = z.object({
  classIds: z.array(zUuid).min(1).max(200),
  subjectId: zUuid,
  maxPeriod: zMax(1000),
  maxExam: zMax(2000).nullable().optional(),
}).strict();
const CourseUpdateSchema = z.object({
  maxPeriod: zMax(1000).optional(),
  maxExam: zMax(2000).optional(),
  teacherMembershipId: zUuid.nullable().optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
}).strict();
const GradesSchema = z.object({
  grades: z.array(z.object({
    enrollmentId: zUuid,
    score: z.number().min(0).max(2000).refine((v) => Math.round(v * 100) === v * 100, 'Deux décimales au plus').nullable(),
    absence: z.enum(['justified', 'unjustified']).nullable(),
    comment: zOptText(200),
  }).strict().refine((g) => g.score == null || g.absence == null, { message: 'Cote ou absence, pas les deux' })).max(500),
}).strict();
const ConductSchema = z.object({
  entries: z.array(z.object({
    enrollmentId: zUuid,
    conduct: z.enum(['E', 'TB', 'B', 'AB', 'M', 'MA']).nullable(),
    absences: z.number().int().min(0).max(200).nullable(),
    remark: zOptText(300),
  }).strict()).max(500),
}).strict();

function sendCsv(res: Response, r: { filename: string; csv: string }) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`);
  res.send(r.csv);
}

@TenantScope()
@Controller('school')
export class PedagogyController {
  constructor(
    private readonly pedagogy: PedagogyService,
    private readonly grades: GradesService,
    private readonly reports: ReportsService,
  ) {}

  // ---------------- Catalogue des cours ----------------
  @Get('subjects') @RequirePermission('school.pedagogy.read')
  subjects(@Ctx() ctx: RequestContext) { return this.pedagogy.subjects(ctx); }

  @Post('subjects') @RequirePermission('school.pedagogy.manage')
  createSubject(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.pedagogy.createSubject(ctx, parse(SubjectSchema, b)); }

  @Post('subjects/defaults') @RequirePermission('school.pedagogy.manage')
  defaultSubjects(@Ctx() ctx: RequestContext) { return this.pedagogy.loadDefaultSubjects(ctx); }

  @Patch('subjects/:id') @RequirePermission('school.pedagogy.manage')
  updateSubject(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.pedagogy.updateSubject(ctx, parse(zUuid, id), parse(SubjectSchema.omit({ code: true }).partial(), b));
  }

  // ---------------- Barèmes et périodes ----------------
  @Get('grading-schemes') @RequirePermission('school.pedagogy.read')
  schemes(@Ctx() ctx: RequestContext, @Query('yearId') yearId?: string) {
    return this.pedagogy.schemes(ctx, yearId ? parse(zUuid, yearId) : undefined);
  }

  @Post('grading-schemes') @RequirePermission('school.pedagogy.manage')
  createScheme(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.pedagogy.createScheme(ctx, parse(SchemeSchema, b)); }

  @Post('grading-schemes/defaults') @RequirePermission('school.pedagogy.manage')
  defaultSchemes(@Ctx() ctx: RequestContext, @Body() b: unknown) {
    return this.pedagogy.defaultSchemes(ctx, parse(z.object({ academicYearId: zUuid }).strict(), b).academicYearId);
  }

  @Patch('evaluation-periods/:id') @RequirePermission('school.pedagogy.manage')
  updatePeriod(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.pedagogy.updatePeriod(ctx, parse(zUuid, id), parse(PeriodSchema.pick({ name: true, startsOn: true, endsOn: true }).partial(), b));
  }

  @Post('evaluation-periods/:id/status') @RequirePermission('school.grades.validate')
  periodStatus(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.pedagogy.setPeriodStatus(ctx, parse(zUuid, id), parse(z.object({ status: z.enum(['planned', 'open', 'closed']) }).strict(), b).status);
  }

  @Post('classes/:id/grading-scheme') @RequirePermission('school.pedagogy.manage')
  setClassScheme(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.pedagogy.setClassScheme(ctx, parse(zUuid, id), parse(z.object({ schemeId: zUuid.nullable() }).strict(), b).schemeId);
  }

  // ---------------- Cours des classes ----------------
  @Get('classes/:id/courses') @RequirePermission('school.pedagogy.read')
  classCourses(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.pedagogy.classCourses(ctx, parse(zUuid, id)); }

  @Post('classes/:id/copy-courses') @RequirePermission('school.pedagogy.manage')
  copyCourses(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.pedagogy.copyCourses(ctx, parse(zUuid, id), parse(z.object({ fromClassId: zUuid }).strict(), b).fromClassId);
  }

  @Post('class-courses') @RequirePermission('school.pedagogy.manage')
  createCourse(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.pedagogy.createCourse(ctx, parse(CourseSchema, b)); }

  @Post('class-courses/bulk') @RequirePermission('school.pedagogy.manage')
  createCoursesBulk(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.pedagogy.createCoursesBulk(ctx, parse(CourseBulkSchema, b)); }

  @Patch('class-courses/:id') @RequirePermission('school.pedagogy.manage')
  updateCourse(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.pedagogy.updateCourse(ctx, parse(zUuid, id), parse(CourseUpdateSchema, b));
  }

  @Delete('class-courses/:id') @RequirePermission('school.pedagogy.manage')
  deleteCourse(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.pedagogy.deleteCourse(ctx, parse(zUuid, id)); }

  @Get('pedagogy/teacher-options') @RequirePermission('school.pedagogy.manage')
  teacherOptions(@Ctx() ctx: RequestContext) { return this.pedagogy.teacherOptions(ctx); }

  @Get('pedagogy/my-courses') @RequirePermission('school.grades.enter')
  myCourses(@Ctx() ctx: RequestContext) { return this.pedagogy.myCourses(ctx); }

  // ---------------- Cotes ----------------
  @Get('classes/:id/grades-overview') @RequirePermission('school.pedagogy.read')
  overview(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.grades.classOverview(ctx, parse(zUuid, id)); }

  @Get('grade-sheets/:id/history') @RequirePermission('school.pedagogy.read')
  history(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.grades.history(ctx, parse(zUuid, id)); }

  @Get('grade-sheets/:courseId/:periodId') @RequirePermission('school.pedagogy.read')
  sheet(@Ctx() ctx: RequestContext, @Param('courseId') courseId: string, @Param('periodId') periodId: string) {
    return this.grades.sheet(ctx, parse(zUuid, courseId), parse(zUuid, periodId));
  }

  @Put('grade-sheets/:courseId/:periodId/grades') @RequirePermission('school.grades.enter')
  saveGrades(@Ctx() ctx: RequestContext, @Param('courseId') courseId: string, @Param('periodId') periodId: string, @Body() b: unknown) {
    return this.grades.saveGrades(ctx, parse(zUuid, courseId), parse(zUuid, periodId), parse(GradesSchema, b).grades);
  }

  @Post('grade-sheets/:id/submit') @RequirePermission('school.grades.enter')
  submit(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.grades.submit(ctx, parse(zUuid, id)); }

  @Post('grade-sheets/:id/validate') @RequirePermission('school.grades.validate')
  validate(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.grades.validate(ctx, parse(zUuid, id)); }

  @Post('grade-sheets/:id/return') @RequirePermission('school.grades.validate')
  sendBack(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.grades.backToDraft(ctx, parse(zUuid, id), parse(Reason, b).reason, 'return');
  }

  @Post('grade-sheets/:id/reopen') @RequirePermission('school.grades.validate')
  reopen(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.grades.backToDraft(ctx, parse(zUuid, id), parse(Reason, b).reason, 'reopen');
  }

  @Get('classes/:id/conduct/:periodId') @RequirePermission('school.pedagogy.read')
  conduct(@Ctx() ctx: RequestContext, @Param('id') id: string, @Param('periodId') periodId: string) {
    return this.grades.conduct(ctx, parse(zUuid, id), parse(zUuid, periodId));
  }

  @Put('classes/:id/conduct/:periodId') @RequirePermission('school.grades.enter')
  saveConduct(@Ctx() ctx: RequestContext, @Param('id') id: string, @Param('periodId') periodId: string, @Body() b: unknown) {
    return this.grades.saveConduct(ctx, parse(zUuid, id), parse(zUuid, periodId), parse(ConductSchema, b).entries);
  }

  // ---------------- Bulletins ----------------
  @Get('reports/overview') @RequirePermission('school.reports.read')
  reportsOverview(@Ctx() ctx: RequestContext, @Query('yearId') yearId?: string) {
    return this.reports.overview(ctx, yearId ? parse(zUuid, yearId) : undefined);
  }

  @Get('reports/classes/:classId/preview') @RequirePermission('school.reports.read')
  preview(@Ctx() ctx: RequestContext, @Param('classId') classId: string, @Query('periodId') periodId: string) {
    return this.reports.preview(ctx, parse(zUuid, classId), parse(zUuid, periodId));
  }

  @Get('reports/classes/:classId/publications') @RequirePermission('school.reports.read')
  publications(@Ctx() ctx: RequestContext, @Param('classId') classId: string) { return this.reports.publications(ctx, parse(zUuid, classId)); }

  @Post('reports/publish') @RequirePermission('school.reports.publish')
  publish(@Ctx() ctx: RequestContext, @Body() b: unknown) {
    const { classId, periodId } = parse(z.object({ classId: zUuid, periodId: zUuid }).strict(), b);
    return this.reports.publish(ctx, classId, periodId);
  }

  @Get('reports/publications/:id') @RequirePermission('school.reports.read')
  publication(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.reports.publication(ctx, parse(zUuid, id)); }

  @Get('reports/publications/:id/results.csv') @RequirePermission('school.grades.export')
  async publicationCsv(@Ctx() ctx: RequestContext, @Param('id') id: string, @Res() res: Response) {
    sendCsv(res, await this.reports.publicationCsv(ctx, parse(zUuid, id)));
  }

  @Post('reports/publications/:id/cancel') @RequirePermission('school.reports.cancel')
  cancel(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.reports.cancel(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }
}
