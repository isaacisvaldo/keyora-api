import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { permissions, roles, type Permission, type Role } from '../../domain/model';
import { jitPermissions } from '../../../modules/access-requests/application/use-cases/access-requests';
import { machinePermissions } from '../../../modules/machine-identities/application/use-cases/machines';

export const slugPattern = /^[a-z][a-z0-9-]{1,62}$/;
export const envPattern = /^[A-Z][A-Z0-9_-]{0,62}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const optional = () => ValidateIf((_object, value) => value !== undefined);
const nullable = () => ValidateIf((_object, value) => value !== undefined && value !== null);
const nameMax = 120;

export class NamedSlug {
  @ApiProperty({ maxLength: nameMax }) @IsString() @MinLength(1) @MaxLength(nameMax) name!: string;
  @ApiProperty({ pattern: slugPattern.source }) @IsString() @Matches(slugPattern) slug!: string;
}
export class Revision {
  @ApiPropertyOptional({ minimum: 1 }) @optional() @IsInt() @Min(1) revision?: number;
}
export class Rename extends Revision {
  @ApiProperty({ maxLength: nameMax }) @IsString() @MinLength(1) @MaxLength(nameMax) name!: string;
}
export class EnvName {
  @ApiProperty({ example: 'DEV', pattern: envPattern.source }) @IsString() @Matches(envPattern) name!: string;
}
export class RenameEnvironment extends Revision {
  @ApiProperty({ example: 'DEV', pattern: envPattern.source }) @IsString() @Matches(envPattern) name!: string;
}
export class SecretMetadata extends Revision {
  @ApiPropertyOptional({ type: [String], maxItems: 20 })
  @optional()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];
  @ApiPropertyOptional({ format: 'date-time', type: String, nullable: true })
  @nullable()
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  expiresAt?: string | null;
}
export class NewSecretDto extends SecretMetadata {
  @ApiProperty({ pattern: '^[A-Za-z_][A-Za-z0-9_]{0,127}$' })
  @IsString()
  @Matches(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/)
  name!: string;
  @ApiProperty({ writeOnly: true, maxLength: 32768 }) @IsString() @MaxLength(32768) value!: string;
}
export class UpdateSecretDto extends SecretMetadata {
  @ApiPropertyOptional({ writeOnly: true, maxLength: 32768 })
  @optional()
  @IsString()
  @MaxLength(32768)
  value?: string;
  @ApiPropertyOptional() @optional() @IsBoolean() disabled?: boolean;
}
export class ImportDto {
  @ApiProperty({ enum: ['env', 'json'] }) @IsIn(['env', 'json']) format!: 'env' | 'json';
  @ApiProperty({ writeOnly: true, maxLength: 500000 })
  @IsString()
  @MinLength(1)
  @MaxLength(500000)
  content!: string;
  @ApiPropertyOptional({ enum: ['reject', 'skip', 'replace'] })
  @optional()
  @IsIn(['reject', 'skip', 'replace'])
  strategy?: 'reject' | 'skip' | 'replace';
}
export class RuntimeDto {
  @ApiProperty({ example: 'demo-org' }) @IsString() @Matches(slugPattern) organization!: string;
  @ApiProperty({ example: 'auth-service' }) @IsString() @Matches(slugPattern) project!: string;
  @ApiProperty({ example: 'DEV' }) @IsString() @Matches(envPattern) environment!: string;
}
export class RuntimeResponse {
  @ApiProperty({ format: 'uuid' }) requestId!: string;
  @ApiProperty() project!: string;
  @ApiProperty() environment!: string;
  @ApiProperty() configurationVersion!: number;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } }) secrets!: Record<string, string>;
}
export class SecretValueResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() version!: number;
  @ApiProperty() value!: string;
}
export class ScopeDto {
  @ApiPropertyOptional({ format: 'uuid' }) @optional() @IsUUID() projectId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @optional() @IsUUID() environmentId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @optional() @IsUUID() secretId?: string;
}
export class NewAccessDto extends ScopeDto {
  @ApiProperty({ enum: jitPermissions }) @IsIn(jitPermissions) permission!: Permission;
  @ApiProperty({ maxLength: 2000 }) @IsString() @MinLength(5) @MaxLength(2000) reason!: string;
  @ApiProperty({ minimum: 1, maximum: 480 }) @IsInt() @Min(1) @Max(480) durationMinutes!: number;
}
export class NewPolicyDto extends ScopeDto {
  @ApiProperty({ maxLength: nameMax }) @IsString() @MinLength(1) @MaxLength(nameMax) name!: string;
  @ApiProperty({ enum: permissions }) @IsIn(permissions) permission!: Permission;
  @ApiProperty({ enum: ['ALLOW', 'DENY', 'REQUIRE_APPROVAL'] })
  @IsIn(['ALLOW', 'DENY', 'REQUIRE_APPROVAL'])
  effect!: 'ALLOW' | 'DENY' | 'REQUIRE_APPROVAL';
  @ApiPropertyOptional({ format: 'uuid' }) @optional() @IsUUID() userId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @optional() @IsUUID() teamId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @optional() @IsUUID() machineId?: string;
  @ApiPropertyOptional({ example: '192.0.2.0/24' })
  @optional()
  @IsString()
  @MaxLength(64)
  sourceNetwork?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @optional()
  @IsISO8601({ strict: true, strictSeparator: true })
  startsAt?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @optional()
  @IsISO8601({ strict: true, strictSeparator: true })
  expiresAt?: string;
}
export class NewMachineDto {
  @ApiProperty({ maxLength: nameMax }) @IsString() @MinLength(1) @MaxLength(nameMax) name!: string;
  @ApiPropertyOptional({ format: 'uuid' }) @optional() @IsUUID() projectId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @optional() @IsUUID() environmentId?: string;
  @ApiProperty({ format: 'date-time' })
  @IsISO8601({ strict: true, strictSeparator: true })
  expiresAt!: string;
  @ApiPropertyOptional({ format: 'uri' })
  @optional()
  @IsUrl({ protocols: ['https'], require_protocol: true, require_tld: false })
  @MaxLength(500)
  issuer?: string;
  @ApiPropertyOptional() @optional() @IsString() @MinLength(1) @MaxLength(500) subject?: string;
  @ApiPropertyOptional() @optional() @IsString() @MinLength(1) @MaxLength(500) audience?: string;
  @ApiProperty({ enum: machinePermissions, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ArrayUnique()
  @IsIn(machinePermissions, { each: true })
  permissions!: Permission[];
}
export class ChangeMachineDto extends Revision {
  @ApiPropertyOptional({ maxLength: nameMax })
  @optional()
  @IsString()
  @MinLength(1)
  @MaxLength(nameMax)
  name?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @optional()
  @IsISO8601({ strict: true, strictSeparator: true })
  expiresAt?: string;
}
export class ProviderDto {
  @ApiProperty() @IsString() @Matches(/^[A-Za-z0-9_-]{1,64}$/) providerId!: string;
}
export class OidcStartDto extends ProviderDto {
  @ApiProperty() @IsString() @Matches(tokenPattern) codeChallenge!: string;
}
export class TicketDto {
  @ApiProperty({ writeOnly: true }) @IsString() @Matches(tokenPattern) ticket!: string;
}
export class OidcCompleteDto extends TicketDto {
  @ApiProperty() @IsString() @Matches(tokenPattern) state!: string;
  @ApiProperty({ writeOnly: true }) @IsString() @Matches(/^[A-Za-z0-9._~-]{43,128}$/) verifier!: string;
  @ApiProperty({ writeOnly: true }) @IsString() @MinLength(1) @MaxLength(8192) code!: string;
}
export class DevicePollDto extends TicketDto {
  @ApiProperty({ writeOnly: true }) @IsString() @MinLength(1) @MaxLength(8192) deviceCode!: string;
}
export class WorkloadDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() organizationId!: string;
  @ApiProperty({ format: 'uri' })
  @IsUrl({ protocols: ['https'], require_protocol: true, require_tld: false })
  @MaxLength(500)
  issuer!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(500) audience!: string;
  @ApiProperty({ writeOnly: true }) @IsString() @MinLength(1) @MaxLength(16384) token!: string;
}
export class ServiceAccountDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() organizationId!: string;
  @ApiProperty({ writeOnly: true }) @IsString() @Matches(tokenPattern) credential!: string;
}
export class RefreshDto {
  @ApiProperty({ writeOnly: true }) @IsString() @Matches(tokenPattern) refreshToken!: string;
}
export class NewMemberDto {
  @ApiProperty({ format: 'uri' })
  @IsUrl({ protocols: ['https'], require_protocol: true, require_tld: false })
  @MaxLength(500)
  issuer!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(500) subject!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(nameMax) displayName!: string;
  @ApiProperty({ enum: Object.keys(roles) }) @IsIn(Object.keys(roles)) role!: Role;
}
export class UpdateMemberDto {
  @ApiPropertyOptional({ enum: Object.keys(roles) }) @optional() @IsIn(Object.keys(roles)) role?: Role;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'DISABLED'] }) @optional() @IsIn(['ACTIVE', 'DISABLED']) status?:
    'ACTIVE' | 'DISABLED';
}
export class UserIdDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() userId!: string;
}
export class ProjectMemberDto extends UserIdDto {
  @ApiProperty({ enum: Object.keys(roles) }) @IsIn(Object.keys(roles)) role!: Role;
}
export class IntegrationDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(nameMax) name!: string;
  @ApiProperty({ enum: ['ELASTICSEARCH', 'OIDC', 'CI_CD'] }) @IsIn(['ELASTICSEARCH', 'OIDC', 'CI_CD']) kind!:
    'ELASTICSEARCH' | 'OIDC' | 'CI_CD';
}
export class SettingsDto {
  @ApiProperty({ minimum: 1, maximum: 365 }) @IsInt() @Min(1) @Max(365) rotationDays!: number;
}

export class CompareEnvironmentsDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() targetEnvironmentId!: string;
}
export class PromoteSecretDto extends CompareEnvironmentsDto {
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) sourceVersion!: number;
  @ApiPropertyOptional({ minimum: 1 }) @optional() @IsInt() @Min(1) targetRevision?: number;
}
export class BulkDeleteDto {
  @ApiProperty({ type: [String], maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  ids!: string[];
}

export class ConfigureProviderDto {
  @ApiProperty({ enum: ['aws-kms', 'local', 'openbao'] }) @IsIn(['aws-kms', 'local', 'openbao']) kind!:
    'aws-kms' | 'local' | 'openbao';
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(500) keyRef!: string;
  @ApiPropertyOptional() @optional() @IsBoolean() makeDefault?: boolean;
}
export class RewrapDto {
  @ApiPropertyOptional({ minimum: 0 }) @optional() @IsInt() @Min(0) @Max(2147483647) afterVersion?: number;
}
