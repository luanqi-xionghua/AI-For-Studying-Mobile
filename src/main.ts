import { createApp } from 'vue'
import './styles/fonts.css'
import './styles/tokens.css'
import './styles/themes.css'
import './styles/mobile.css'
import { initAppearance } from './settings/appearance.ts'
import App from './App.vue'

initAppearance()
createApp(App).mount('#app')
