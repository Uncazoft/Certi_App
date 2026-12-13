import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { InicioService, RespuestaInicio } from '../../core/services/inicio.service';
import { apiErrorMessage } from '../../core/utils/api-error';
import { EstadoComponent } from '../../shared/estado/estado.component';
import { DestinoInicio, InicioCandidatoComponent } from './inicio-candidato.component';
import { InicioEvaluadorComponent } from './inicio-evaluador.component';
import { InicioAdminComponent } from './inicio-admin.component';
import { InicioSuperComponent } from './inicio-super.component';

/**
 * Pestaña Inicio: carga GET /inicio una vez al entrar y elige la vista del rol.
 * Cada rol tiene su vista: candidato, evaluador, admin (operación) y super admin (gobierno).
 */
@Component({
  selector: 'app-inicio',
  standalone: true,
  imports: [EstadoComponent, InicioCandidatoComponent, InicioEvaluadorComponent, InicioAdminComponent, InicioSuperComponent],
  template: `
    @if (cargando()) {
      <app-estado tipo="cargando" titulo="Cargando tu inicio…" />
    } @else if (error()) {
      <app-estado tipo="error" [mensaje]="error()" (reintentar)="cargar()" />
    } @else if (datos(); as d) {
      @if (d.rol === 'CANDIDATO') {
        <app-inicio-candidato [datos]="$any(d)" [nombre]="nombre()" (ir)="ir.emit($event)" />
      } @else if (d.rol === 'EVALUADOR') {
        <app-inicio-evaluador [datos]="$any(d)" [nombre]="nombre()" (ir)="ir.emit($event)" (verDocumentos)="verDocumentos.emit()" />
      } @else if (d.rol === 'SUPER_ADMIN') {
        <app-inicio-super [datos]="$any(d)" [nombre]="nombre()" (ir)="ir.emit($event)" (recargar)="cargar()" />
      } @else if (d.rol === 'ADMIN') {
        <app-inicio-admin [datos]="$any(d)" [nombre]="nombre()" (ir)="ir.emit($event)" (recargar)="cargar()" />
      }
    }
  `,
})
export class InicioComponent implements OnInit {
  private readonly svc = inject(InicioService);
  nombre = input('');
  ir = output<DestinoInicio>();
  /** El evaluador abre sus documentos de Mi perfil. */
  verDocumentos = output<void>();

  datos = signal<RespuestaInicio | null>(null);
  cargando = signal(true);
  error = signal('');

  ngOnInit() { void this.cargar(); }

  async cargar() {
    this.cargando.set(true);
    this.error.set('');
    try {
      this.datos.set(await this.svc.cargar());
    } catch (err) {
      this.error.set(apiErrorMessage(err));
    } finally {
      this.cargando.set(false);
    }
  }
}
