import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { store } from './shared/api/client'
import { Application } from './app/Application'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/fraunces'
import './app/styles.css'

document.documentElement.classList.add('js')
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider store={store}>
      <Application />
    </Provider>
  </StrictMode>,
)
