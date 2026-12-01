import {
  Injectable,
  SetMetadata,
  UseGuards,
  applyDecorators,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiBearerAuth } from '@nestjs/swagger';
import type { Permission } from '@gp/shared/enums';

import { AppError } from '../../common/errors';
import type { GpRequest } from '../../common/request';
import { AdminAuthGuard } from '../admin/admin.guards';

const ANY_PERMISSION = 'gp:admin-any-permission';

/** RBAC with "any of": the admin needs AT LEAST ONE of the listed permissions (the sidebar group uses the same rule). */
@Injectable()
export class AnyPermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const anyOf =
      this.reflector.getAllAndOverride<Permission[] | undefined>(ANY_PERMISSION, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];
    const admin = context.switchToHttp().getRequest<GpRequest>().admin;
    if (!admin) throw new AppError('UNAUTHENTICATED', 'Admin sign-in required');
    if (anyOf.length > 0 && !anyOf.some((p) => admin.permissions.includes(p))) {
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', {
        missingPermissions: anyOf,
        anyOf: true,
      });
    }
    return true;
  }
}

/** Blockchain section permissions: any of `system.read` / `deposits.read` (same as the sidebar group). */
export const CHAIN_READ_PERMISSIONS: Permission[] = ['system.read', 'deposits.read'];

/** Admin bearer token (authenticated first) + "any of" RBAC. */
export const ChainAdminAuth = (...anyOf: Permission[]) =>
  applyDecorators(
    SetMetadata(ANY_PERMISSION, anyOf.length ? anyOf : CHAIN_READ_PERMISSIONS),
    UseGuards(AdminAuthGuard, AnyPermissionGuard),
    ApiBearerAuth('admin'),
  );
