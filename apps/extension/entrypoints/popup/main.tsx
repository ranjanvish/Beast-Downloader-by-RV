import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'

document.documentElement.classList.toggle(
  'toolbar-popup',
  !new URLSearchParams(location.search).has('window')
)

const root = document.getElementById('root')

if (root) {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  )
}
