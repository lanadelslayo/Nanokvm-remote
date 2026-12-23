import { requireNativeModule } from 'expo';

interface ClientCertModule {
  /** Returns a picked file as base64 and deletes the temporary copy. */
  takeFile(fileUri: string): Promise<string>;
  /** Checks and stores a .p12 file given as base64, and returns the certificate's name. */
  importCertificate(file: string, password: string): Promise<string>;
  /** Makes the stored certificate available to the web view. Resolves to null when there is none. */
  loadCertificate(): Promise<string | null>;
  removeCertificate(): Promise<void>;
}

export default requireNativeModule<ClientCertModule>('ClientCert');
