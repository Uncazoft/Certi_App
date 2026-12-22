import { DOCUMENT, Injectable, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { ActivatedRouteSnapshot, NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

const SITIO = 'https://baikalestrategia.com';

/** Lo que Google lee de cada página pública. Se declara en `data.seo` de la ruta. */
export interface SeoRuta { titulo: string; descripcion: string }

/**
 * Título, descripción y URL canónica por ruta. Las rutas sin `data.seo`
 * (sesión, expedientes, certificados de personas) se marcan noindex.
 */
@Injectable({ providedIn: 'root' })
export class SeoService {
  private readonly router = inject(Router);
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);
  private readonly doc = inject(DOCUMENT);

  iniciar() {
    this.router.events.pipe(filter(e => e instanceof NavigationEnd)).subscribe(() => {
      let ruta: ActivatedRouteSnapshot = this.router.routerState.snapshot.root;
      while (ruta.firstChild) ruta = ruta.firstChild;
      this.aplicar(ruta.data['seo'] as SeoRuta | undefined, this.router.url.split(/[?#]/)[0]);
    });
  }

  private aplicar(seo: SeoRuta | undefined, ruta: string) {
    let canonica = this.doc.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!seo) {
      this.title.setTitle('Baikal Estrategia');
      this.meta.updateTag({ name: 'robots', content: 'noindex' });
      canonica?.remove();
      return;
    }
    const url = SITIO + ruta;
    this.title.setTitle(seo.titulo);
    this.meta.removeTag('name="robots"');
    this.meta.updateTag({ name: 'description', content: seo.descripcion });
    this.meta.updateTag({ property: 'og:title', content: seo.titulo });
    this.meta.updateTag({ property: 'og:description', content: seo.descripcion });
    this.meta.updateTag({ property: 'og:url', content: url });
    if (!canonica) {
      canonica = this.doc.createElement('link');
      canonica.setAttribute('rel', 'canonical');
      this.doc.head.appendChild(canonica);
    }
    canonica.setAttribute('href', url);
  }
}
