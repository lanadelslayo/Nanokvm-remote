import { requireNativeModule } from 'expo';

interface ClientCertModule {
  /** Checks and stores a .p12 file, and returns the certificate's name. */
  importCertificate(fileUri: string, password: string): Promise<string>;
  /** Makes the stored certificate available to the web view. Resolves to null when there is none. */
  loadCertificate(): Promise<string | null>;
  removeCertificate(): Promise<void>;
}

export default requireNativeModule<ClientCertModule>('ClientCert');
