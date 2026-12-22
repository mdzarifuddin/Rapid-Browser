import { createRoot } from 'react-dom/client'
import { Chrome } from './Chrome'
import { Page } from './Pages'
import { UpdateToast } from './Toast'
import './style.css'

const name = location.hostname
document.body.dataset.page = name
createRoot(document.getElementById('root')!).render(name === 'ui' ? <Chrome /> : name === 'toast' ? <UpdateToast /> : <Page name={name} />)
