import { Component, inject, signal, OnInit, OnDestroy, ElementRef, ViewChild, output } from '@angular/core';
import { pestanaOculta } from '../modulos-ocultos';
import { CommonModule } from '@angular/common';
import { NotificationsService, AppNotification } from '../../core/services/notifications.service';

const POLL_INTERVAL_MS = 30_000;
/** Solo informan: no llevan a una pantalla de administración. */
const INFO_ONLY_TYPES = ['PROCESO', 'DOCUMENTO', 'COTIZACION'];

/** Campanita de notificaciones in-app, visible solo para ADMIN/SUPER_ADMIN. */
@Component({
  selector: 'app-notifications-bell',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './notifications-bell.component.html',
  styleUrl: './notifications-bell.component.css',
})
export class NotificationsBellComponent implements OnInit, OnDestroy {
  private readonly notifSvc = inject(NotificationsService);

  @ViewChild('bellBtn') bellBtn!: ElementRef<HTMLButtonElement>;

  /** Emite cuando el admin quiere ver el detalle de una solicitud (navega a la vista de Solicitudes y resalta la ficha, si la notificación trae ficha_id). */
  openSolicitudes = output<string | null>();
  /** Notificación de foto de perfil: navega a Usuarios y filtra por el nombre del candidato. */
  openUsuario = output<{ user_id: string; full_name: string | null }>();
  /** Notificación de documento subido: navega a Solicitudes de Certificación → Documentos del candidato. */
  openParticipantDocs = output<{ participant_id: string; full_name: string | null; user_id?: string | null }>();
  /** Aviso de un expediente (evidencia nueva, carta firmada, recordatorio…): lo abre en su etapa. */
  openExpediente = output<{ process_id: string; etapa: string | null }>();
  /** Aviso que solo lleva a una pestaña (p. ej. "Tienes 5 candidatos nuevos" → Mis procesos). */
  openTab = output<string>();

  open = signal(false);
  unreadCount = signal(0);
  notifications = signal<AppNotification[]>([]);
  loading = signal(false);
  dropdownPos = signal({ top: 0, left: 0, width: 340, maxHeight: 420 });

  private pollHandle: ReturnType<typeof setInterval> | null = null;

  async ngOnInit() {
    await this.refreshUnreadCount();
    this.pollHandle = setInterval(() => this.refreshUnreadCount(), POLL_INTERVAL_MS);
  }

  ngOnDestroy() {
    if (this.pollHandle) clearInterval(this.pollHandle);
  }

  async refreshUnreadCount() {
    this.unreadCount.set(await this.notifSvc.unreadCount());
  }

  async toggle() {
    const willOpen = !this.open();
    if (willOpen) {
      // Alineado a la campana, pero siempre dentro de la pantalla (en un
      // teléfono la campana queda cerca del borde derecho del menú).
      const rect = this.bellBtn.nativeElement.getBoundingClientRect();
      const margen = 8;
      const ancho = Math.min(340, window.innerWidth - margen * 2);
      const left = Math.max(margen, Math.min(rect.left, window.innerWidth - ancho - margen));
      const top = rect.bottom + margen;
      this.dropdownPos.set({ top, left, width: ancho, maxHeight: Math.max(200, Math.min(420, window.innerHeight - top - margen)) });
    }
    this.open.set(willOpen);
    if (willOpen) await this.loadList();
  }

  close() {
    this.open.set(false);
  }

  private async loadList() {
    this.loading.set(true);
    // Solo las pendientes: una notificación leída ya no ocupa lugar en el panel.
    this.notifications.set(await this.notifSvc.list(true));
    this.loading.set(false);
  }

  async markRead(n: AppNotification, ev: Event) {
    ev.stopPropagation();
    const ok = await this.notifSvc.markRead(n.id);
    if (ok) {
      // Al marcarla como leída sale del panel y baja el contador al instante.
      this.notifications.update(list => list.filter(x => x.id !== n.id));
      this.unreadCount.update(c => Math.max(0, c - 1));
      await this.refreshUnreadCount();
    }
  }

  /** Cuántos avisos iguales se juntaron en este (p. ej. varias evidencias seguidas). */
  agrupados(n: AppNotification): number {
    const v = Number(n.payload?.['agrupados'] ?? 1);
    return Number.isFinite(v) ? v : 1;
  }

  /** Texto del botón de acción, según el tipo de notificación. */
  actionLabel(n: AppNotification): string {
    if (n.payload?.['process_id']) return 'Abrir expediente';
    if (n.payload?.['tab'] === 'mis-procesos') return 'Ver mis procesos';
    if (n.payload?.['tab'] === 'perfil') return 'Ir a mi perfil';
    if (n.payload?.['tab'] === 'presencial') return 'Ver mi día';
    // Cursos ocultos por ahora: el aviso solo se marca como leído.
    if (pestanaOculta(String(n.payload?.['tab'] ?? ''))) return 'Marcar como leída';
    if (n.payload?.['tab'] === 'mis-cursos') return 'Ver mis cursos';
    if (n.payload?.['tab'] === 'capacitacion') return 'Ir a Capacitación';
    if (n.type === 'CREDENCIAL' && n.payload?.['user_id']) return 'Ver evaluador';
    if (n.type === 'AVATAR_UPLOADED') return 'Ver usuario';
    if (n.type === 'DOCUMENT_UPLOADED') return 'Ver documentos';
    if (INFO_ONLY_TYPES.includes(n.type)) return 'Marcar como leída';
    return 'Ver solicitud';
  }

  /**
   * Acción principal de cada notificación — a dónde navega depende del
   * tipo, porque cada una vive en una parte distinta del dashboard:
   *  - AVATAR_UPLOADED   → Usuarios (filtrado por nombre)
   *  - DOCUMENT_UPLOADED → Solicitudes de Certificación → Documentos
   *  - cualquier otra (fichas de registro, etc.) → Solicitudes de Ficha
   */
  async handleAction(n: AppNotification, ev: Event) {
    ev.stopPropagation();
    if (!n.read) await this.markRead(n, ev);
    const processId = n.payload?.['process_id'] as string | undefined;
    if (processId) {
      this.close();
      this.openExpediente.emit({ process_id: processId, etapa: (n.payload?.['etapa'] as string | undefined) ?? null });
      return;
    }
    if (typeof n.payload?.['tab'] === 'string') {
      this.close();
      this.openTab.emit(n.payload['tab'] as string);
      return;
    }
    if (INFO_ONLY_TYPES.includes(n.type) || n.type === 'RECORDATORIO') return;
    this.close();
    if (n.type === 'AVATAR_UPLOADED' || (n.type === 'CREDENCIAL' && n.payload?.['user_id'])) {
      this.openUsuario.emit({
        user_id: (n.payload?.['user_id'] as string) ?? '',
        full_name: (n.payload?.['full_name'] as string) ?? null,
      });
      return;
    }
    if (n.type === 'DOCUMENT_UPLOADED') {
      this.openParticipantDocs.emit({
        participant_id: (n.payload?.['participant_id'] as string) ?? '',
        full_name: (n.payload?.['full_name'] as string) ?? null,
        user_id: (n.payload?.['user_id'] as string | null) ?? null,
      });
      return;
    }
    this.openSolicitudes.emit(n.payload?.ficha_id ?? null);
  }
}
