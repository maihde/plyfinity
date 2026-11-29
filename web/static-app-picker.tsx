import { createRoot } from 'react-dom/client'
import { AppPicker } from './app-picker'

const mount = document.getElementById('app-picker')
if (mount) createRoot(mount).render(<AppPicker currentPath={mount.dataset.currentPath} />)
