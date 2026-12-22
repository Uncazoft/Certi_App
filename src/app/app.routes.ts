import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/guards/auth.guard';

export const routes: Routes = [
  {
    path: '',
    data: { seo: { titulo: 'Baikal Estrategia — Certificación de Competencias Laborales', descripcion: 'En Baikal Estrategia acompañamos a personas y empresas a certificar sus competencias laborales en los estándares del CONOCER, con validez oficial en México.' } },
    loadComponent: () => import('./pages/home/home').then(m => m.HomeComponent)
  },
  {
    path: 'certificaciones',
    data: { seo: { titulo: 'Certificaciones CONOCER disponibles | Baikal Estrategia', descripcion: 'Consulta los estándares de competencia laboral del CONOCER disponibles y elige el tuyo para iniciar tu certificación.' } },
    loadComponent: () => import('./pages/certificaciones/certificaciones').then(m => m.CertificacionesComponent)
  },
  {
    path: 'login',
    loadComponent: () => import('./auth/login/login').then(m => m.LoginComponent),
    canActivate: [guestGuard]
  },
  {
    path: 'registro',
    data: { seo: { titulo: 'Crear cuenta | Baikal Estrategia', descripcion: 'Crea tu cuenta gratis para iniciar tu proceso de certificación de competencias laborales.' } },
    loadComponent: () => import('./auth/registro/registro').then(m => m.RegistroComponent),
    canActivate: [guestGuard]
  },
  {
    path: 'dashboard',
    loadComponent: () => import('./dashboard/dashboard').then(m => m.DashboardComponent),
    canActivate: [authGuard]
  },
  {
    // Expediente a pantalla completa, en su propia pestaña.
    path: 'expediente/:id',
    loadComponent: () => import('./pages/expediente/expediente').then(m => m.ExpedientePageComponent),
    canActivate: [authGuard]
  },
  {
    path: 'verificar',
    data: { seo: { titulo: 'Verificar certificado | Baikal Estrategia', descripcion: 'Comprueba la validez de un certificado con su folio o código de verificación.' } },
    loadComponent: () => import('./pages/verify-certificate/verify-certificate').then(m => m.VerifyCertificateComponent)
  },
  {
    path: 'verificar/:ref',
    loadComponent: () => import('./pages/verify-certificate/verify-certificate').then(m => m.VerifyCertificateComponent)
  },
  {
    path: '**',
    redirectTo: ''
  }
];
