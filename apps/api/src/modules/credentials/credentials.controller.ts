import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  CreateCredentialSchema,
  ListCredentialsQuerySchema,
  RevealCredentialRequestSchema,
  type CreateCredentialRequest,
  type ListCredentialsQuery,
  type RevealCredentialRequest,
} from '@vault/shared';
import { CurrentUser, type AuthenticatedUser } from '../../common/decorators';
import { extractRequestMetadata } from '../../common/request-context';
import {
  UuidValidationPipe,
  ZodValidationPipe,
} from '../../common/zod-validation.pipe';
import { setNoStoreHeaders } from '../auth/auth.cookies';
import {
  CredentialsService,
  UpdateCredentialRequestSchema,
  type UpdateCredentialRequest,
} from './credentials.service';

@Controller('credentials')
export class CredentialsController {
  constructor(
    @Inject(CredentialsService) private readonly credentialsService: CredentialsService,
  ) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(ListCredentialsQuerySchema)) query: ListCredentialsQuery,
  ) {
    return this.credentialsService.list(user.id, query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateCredentialSchema)) body: CreateCredentialRequest,
    @Req() req: Request,
  ) {
    const credential = await this.credentialsService.create(
      user.id,
      body,
      extractRequestMetadata(req),
    );
    return { credential };
  }

  @Get(':id')
  async getOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UuidValidationPipe) id: string,
  ) {
    const credential = await this.credentialsService.getById(user.id, id);
    return { credential };
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UuidValidationPipe) id: string,
    @Body(new ZodValidationPipe(UpdateCredentialRequestSchema)) body: UpdateCredentialRequest,
    @Req() req: Request,
  ) {
    const credential = await this.credentialsService.update(
      user.id,
      id,
      body,
      extractRequestMetadata(req),
    );
    return { credential };
  }

  @Delete(':id')
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UuidValidationPipe) id: string,
    @Req() req: Request,
  ) {
    return this.credentialsService.remove(user.id, id, extractRequestMetadata(req));
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post(':id/reveal')
  @HttpCode(HttpStatus.OK)
  async reveal(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UuidValidationPipe) id: string,
    @Body(new ZodValidationPipe(RevealCredentialRequestSchema)) body: RevealCredentialRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    setNoStoreHeaders(res);
    return this.credentialsService.reveal(
      user.id,
      id,
      body,
      extractRequestMetadata(req),
    );
  }
}
