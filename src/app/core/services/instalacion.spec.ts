import { esDispositivoIOS } from './instalacion.service';

describe('instalación: detectar iPhone/iPad', () => {
  it('reconoce iPhone y el iPad que se presenta como Mac táctil', () => {
    expect(esDispositivoIOS('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)', 'iPhone', 5)).toBe(true);
    expect(esDispositivoIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5)).toBe(true);
  });
  it('no confunde Android, una Mac de escritorio ni Windows', () => {
    expect(esDispositivoIOS('Mozilla/5.0 (Linux; Android 14; Pixel 8)', 'Linux armv8l', 5)).toBe(false);
    expect(esDispositivoIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0)).toBe(false);
    expect(esDispositivoIOS('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32', 0)).toBe(false);
  });
});
