import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { RequestContext } from '../common/context.js';
import { Ctx, RequirePermission, TenantScope } from '../common/decorators.js';
import { parse, zEmail, zOptText, zUuid } from '../common/validation.js';
import { ClassesService } from './classes.service.js';
import { EnrollmentsService } from './enrollments.service.js';
import { StudentsService } from './students.service.js';
import { YearsService } from './years.service.js';

/** Date calendaire réelle (refuse 2030-02-30), bornée à des années plausibles. */
const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date AAAA-MM-JJ').refine((d) => {
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d && d >= '1900-01-01' && d <= '2200-12-31';
}, 'Date invalide');
const Reason = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

const YearSchema = z.object({
  name: z.string().trim().min(4).max(40),
  startsOn: zDate,
  endsOn: zDate,
  status: z.enum(['planned', 'open']).optional(),
}).strict();
const LevelSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/),
  name: z.string().trim().min(2).max(80),
  cycle: z.enum(['maternelle', 'primaire', 'education_de_base', 'humanites', 'superieur', 'autre']),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  isActive: z.boolean().optional(),
}).strict();
const zDivision = z.string().trim().toUpperCase().regex(/^[A-Z]{1,2}$/, 'Lettre de A à Z (ou AA à ZZ)');
const SectionSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/),
  name: z.string().trim().min(2).max(80),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  isActive: z.boolean().optional(),
}).strict();
const ClassSchema = z.object({
  academicYearId: zUuid,
  levelId: zUuid,
  sectionId: zUuid.nullable().optional(),
  division: zDivision.nullable().optional(),
  name: z.string().trim().min(1).max(60).optional(),
  optionLabel: zOptText(80),
  capacity: z.number().int().min(1).max(500).nullable().optional(),
  room: zOptText(60),
  homeroomMembershipId: zUuid.nullable().optional(),
  isActive: z.boolean().optional(),
}).strict();

const BulkClassSchema = z.object({
  academicYearId: zUuid,
  levelId: zUuid,
  sectionId: zUuid.nullable().optional(),
  divisions: z.array(zDivision).min(1).max(26),
  optionLabel: zOptText(80),
  capacity: z.number().int().min(1).max(500).nullable().optional(),
}).strict();

const StudentFields = {
  matricule: z.string().trim().regex(/^[A-Za-z0-9/._-]{1,30}$/, 'Matricule : lettres, chiffres, / . _ -').optional(),
  lastName: z.string().trim().min(1).max(80).transform((v) => v.toUpperCase()),
  postName: zOptText(80).transform((v) => (v ? v.toUpperCase() : v)),
  firstName: zOptText(80),
  gender: z.enum(['M', 'F']),
  birthDate: zDate.nullable().optional(),
  birthPlace: zOptText(120),
  nationality: z.string().regex(/^[A-Z]{2}$/).optional(),
  address: zOptText(500),
  phone: zOptText(40),
  email: zEmail.nullable().optional(),
  previousSchool: zOptText(200),
  medicalNotes: zOptText(2000),
  notes: zOptText(2000),
};
const GuardianSchema = z.object({
  guardianId: zUuid.optional(),
  fullName: z.string().trim().min(2).max(200).optional(),
  phone: zOptText(40),
  phone2: zOptText(40),
  email: zEmail.nullable().optional(),
  address: zOptText(500),
  profession: zOptText(120),
  relationship: z.enum(['pere', 'mere', 'tuteur', 'tutrice', 'grand_parent', 'frere_soeur', 'autre']),
  isPrimary: z.boolean().optional(),
  canPickup: z.boolean().optional(),
}).strict().refine((g) => g.guardianId || g.fullName, 'Responsable existant ou nom requis');
const CreateStudentSchema = z.object({
  ...StudentFields,
  guardians: z.array(GuardianSchema).max(6).optional(),
  enrollment: z.object({
    classId: zUuid,
    kind: z.enum(['new', 'reenrollment', 'transfer_in']).optional(),
    enrolledOn: zDate.optional(),
  }).strict().optional(),
  clientRef: zUuid.optional(),
  confirmDuplicate: z.boolean().optional(),
}).strict().refine((s) => s.postName || s.firstName, { message: 'Postnom ou prénom requis', path: ['firstName'] });
const UpdateStudentSchema = z.object({
  ...StudentFields,
  status: z.enum(['active', 'inactive', 'graduated', 'transferred', 'withdrawn']),
}).partial().strict();
const UpdateGuardianSchema = z.object({
  fullName: z.string().trim().min(2).max(200).optional(),
  phone: zOptText(40), phone2: zOptText(40), email: zEmail.nullable().optional(),
  address: zOptText(500), profession: zOptText(120),
}).strict();
const ListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'inactive', 'graduated', 'transferred', 'withdrawn']).optional(),
  classId: zUuid.optional(),
  yearId: zUuid.optional(),
  notEnrolledInYear: zUuid.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
const EnrollSchema = z.object({
  studentId: zUuid,
  classId: zUuid,
  kind: z.enum(['new', 'reenrollment', 'transfer_in']).optional(),
  enrolledOn: zDate.optional(),
  clientRef: zUuid.optional(),
}).strict();
const TransferSchema = z.object({ classId: zUuid, reason: z.string().trim().min(3).max(1000) }).strict();
const WithdrawSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  leftOn: zDate.optional(),
  studentStatus: z.enum(['withdrawn', 'transferred', 'active']).optional(),
}).strict();
const BulkSchema = z.object({
  classId: zUuid,
  studentIds: z.array(zUuid).min(1).max(500),
  kind: z.enum(['new', 'reenrollment', 'transfer_in']).optional(),
}).strict();
const YearQuery = z.object({ yearId: zUuid.optional() });

@TenantScope()
@Controller('school')
export class AcademicsController {
  constructor(
    private readonly years: YearsService,
    private readonly classes: ClassesService,
    private readonly students: StudentsService,
    private readonly enrollments: EnrollmentsService,
  ) {}

  // ---------------- Années scolaires et niveaux ----------------
  @Get('years') @RequirePermission('school.years.read')
  listYears(@Ctx() ctx: RequestContext) { return this.years.listYears(ctx); }

  @Post('years') @RequirePermission('school.years.create')
  createYear(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.years.createYear(ctx, parse(YearSchema, b)); }

  @Patch('years/:id') @RequirePermission('school.years.update')
  updateYear(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.years.updateYear(ctx, parse(zUuid, id), parse(YearSchema.partial(), b));
  }

  @Post('years/:id/set-current') @RequirePermission('school.years.update')
  setCurrent(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.years.setCurrent(ctx, parse(zUuid, id)); }

  @Post('years/:id/close') @RequirePermission('school.years.update')
  close(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.years.closeYear(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }

  @Post('years/:id/reopen') @RequirePermission('school.years.update')
  reopen(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.years.reopenYear(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }

  @Post('years/:id/copy-classes') @RequirePermission('school.classes.create')
  copyClasses(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.years.copyClasses(ctx, parse(zUuid, id), parse(z.object({ fromYearId: zUuid }).strict(), b).fromYearId);
  }

  @Get('levels') @RequirePermission('school.years.read')
  levels(@Ctx() ctx: RequestContext) { return this.years.listLevels(ctx); }

  @Post('levels') @RequirePermission('school.years.create')
  createLevel(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.years.createLevel(ctx, parse(LevelSchema, b)); }

  @Post('levels/defaults') @RequirePermission('school.years.create')
  defaultLevels(@Ctx() ctx: RequestContext) { return this.years.loadDefaultLevels(ctx); }

  @Patch('levels/:id') @RequirePermission('school.years.update')
  updateLevel(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.years.updateLevel(ctx, parse(zUuid, id), parse(LevelSchema.omit({ code: true }).partial(), b));
  }

  // ---------------- Sections (filières) ----------------
  @Get('sections') @RequirePermission('school.years.read')
  sections(@Ctx() ctx: RequestContext) { return this.years.listSections(ctx); }

  @Post('sections') @RequirePermission('school.years.create')
  createSection(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.years.createSection(ctx, parse(SectionSchema, b)); }

  @Post('sections/defaults') @RequirePermission('school.years.create')
  defaultSections(@Ctx() ctx: RequestContext) { return this.years.loadSuggestedSections(ctx); }

  @Patch('sections/:id') @RequirePermission('school.years.update')
  updateSection(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.years.updateSection(ctx, parse(zUuid, id), parse(SectionSchema.omit({ code: true }).partial(), b));
  }

  // ---------------- Classes ----------------
  @Get('classes') @RequirePermission('school.classes.read')
  listClasses(@Ctx() ctx: RequestContext, @Query() q: unknown) { return this.classes.list(ctx, parse(YearQuery, q).yearId); }

  @Post('classes') @RequirePermission('school.classes.create')
  createClass(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.classes.create(ctx, parse(ClassSchema, b)); }

  @Post('classes/bulk') @RequirePermission('school.classes.create')
  createClasses(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.classes.createBulk(ctx, parse(BulkClassSchema, b)); }

  @Post('classes/:id/parallel') @RequirePermission('school.classes.create')
  addParallel(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.classes.addParallel(ctx, parse(zUuid, id)); }

  @Get('classes/:id') @RequirePermission('school.classes.read')
  getClass(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.classes.get(ctx, parse(zUuid, id)); }

  @Patch('classes/:id') @RequirePermission('school.classes.update')
  updateClass(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.classes.update(ctx, parse(zUuid, id), parse(ClassSchema.omit({ academicYearId: true }).partial(), b));
  }

  @Get('classes/:id/roster.csv') @RequirePermission('school.students.export')
  async roster(@Ctx() ctx: RequestContext, @Param('id') id: string, @Res() res: Response) {
    const r = await this.classes.rosterCsv(ctx, parse(zUuid, id));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`);
    res.send(r.csv);
  }

  // ---------------- Élèves et responsables ----------------
  @Get('students') @RequirePermission('school.students.read')
  listStudents(@Ctx() ctx: RequestContext, @Query() q: unknown) { return this.students.list(ctx, parse(ListQuery, q)); }

  @Get('students/export.csv') @RequirePermission('school.students.export')
  async exportStudents(@Ctx() ctx: RequestContext, @Query() q: unknown, @Res() res: Response) {
    const csv = await this.students.exportCsv(ctx, parse(YearQuery, q).yearId);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="eleves-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  }

  @Post('students') @RequirePermission('school.students.create')
  createStudent(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.students.create(ctx, parse(CreateStudentSchema, b)); }

  @Get('students/:id') @RequirePermission('school.students.read')
  getStudent(@Ctx() ctx: RequestContext, @Param('id') id: string) { return this.students.get(ctx, parse(zUuid, id)); }

  @Patch('students/:id') @RequirePermission('school.students.update')
  updateStudent(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.students.update(ctx, parse(zUuid, id), parse(UpdateStudentSchema, b));
  }

  @Post('students/:id/guardians') @RequirePermission('school.students.update')
  linkGuardian(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.students.linkGuardian(ctx, parse(zUuid, id), parse(GuardianSchema, b));
  }

  @Delete('students/:id/guardians/:guardianId') @RequirePermission('school.students.update')
  unlinkGuardian(@Ctx() ctx: RequestContext, @Param('id') id: string, @Param('guardianId') gid: string) {
    return this.students.unlinkGuardian(ctx, parse(zUuid, id), parse(zUuid, gid));
  }

  @Get('guardians') @RequirePermission('school.students.read')
  guardians(@Ctx() ctx: RequestContext, @Query('q') q: unknown) {
    return this.students.searchGuardians(ctx, parse(z.string().trim().min(2).max(100), q));
  }

  @Patch('guardians/:id') @RequirePermission('school.students.update')
  updateGuardian(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.students.updateGuardian(ctx, parse(zUuid, id), parse(UpdateGuardianSchema, b));
  }

  // ---------------- Inscriptions ----------------
  @Post('enrollments') @RequirePermission('school.enrollments.create')
  enroll(@Ctx() ctx: RequestContext, @Body() b: unknown) { return this.enrollments.enroll(ctx, parse(EnrollSchema, b)); }

  @Post('enrollments/bulk') @RequirePermission('school.enrollments.create')
  bulk(@Ctx() ctx: RequestContext, @Body() b: unknown) {
    const x = parse(BulkSchema, b);
    return this.enrollments.bulk(ctx, x.classId, x.studentIds, x.kind);
  }

  @Get('enrollments/candidates') @RequirePermission('school.enrollments.read')
  candidates(@Ctx() ctx: RequestContext, @Query() q: unknown) {
    const x = parse(z.object({ fromClassId: zUuid, toYearId: zUuid }), q);
    return this.enrollments.candidates(ctx, x.fromClassId, x.toYearId);
  }

  @Post('enrollments/:id/transfer') @RequirePermission('school.enrollments.update')
  transfer(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    const x = parse(TransferSchema, b);
    return this.enrollments.transfer(ctx, parse(zUuid, id), x.classId, x.reason);
  }

  @Post('enrollments/:id/withdraw') @RequirePermission('school.enrollments.cancel')
  withdraw(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.enrollments.withdraw(ctx, parse(zUuid, id), parse(WithdrawSchema, b));
  }

  @Post('enrollments/:id/cancel') @RequirePermission('school.enrollments.cancel')
  cancel(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return this.enrollments.cancel(ctx, parse(zUuid, id), parse(Reason, b).reason);
  }

  @Get('stats/enrollment') @RequirePermission('school.enrollments.read')
  stats(@Ctx() ctx: RequestContext, @Query() q: unknown) { return this.enrollments.stats(ctx, parse(YearQuery, q).yearId); }
}
