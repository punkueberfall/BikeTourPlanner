import puppeteer from 'puppeteer-core'

export const launch = (viewport = { width: 1440, height: 900 }) =>
    puppeteer.launch({
        executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
        args: ['--hide-scrollbars', ...(process.env.CI ? ['--no-sandbox', '--disable-setuid-sandbox'] : [])],
        defaultViewport: viewport,
    })
