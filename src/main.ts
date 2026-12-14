// First, so settings saved under the old name are in place before any store reads them.
import './app/storageRename'
import { mount } from 'svelte'
import './styles/global.css'
import App from './app/App.svelte'

export default mount(App, { target: document.getElementById('app')! })
