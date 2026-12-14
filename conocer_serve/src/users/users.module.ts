import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CertificationsModule } from '../certifications/certifications.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [AuthModule, CertificationsModule],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
