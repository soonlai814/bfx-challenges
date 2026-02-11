#!/usr/bin/env node
'use strict'

const readline = require('readline')
const ExchangeNode = require('./src/exchange-node')

// Parse command line arguments
const args = process.argv.slice(2)
const grapeUrl = args.find(arg => arg.startsWith('--grape='))?.split('=')[1] || 'http://127.0.0.1:30001'

console.log('╔════════════════════════════════════════════╗')
console.log('║   P2P Distributed Exchange on Grenache    ║')
console.log('╚════════════════════════════════════════════╝')
console.log('')

// Create and start exchange node
const node = new ExchangeNode(grapeUrl)

// Setup event handlers
node.onOrder((order, result) => {
  if (order.nodeId === node.nodeId) {
    console.log(`\n✅ Order submitted: ${order.side.toUpperCase()} ${order.amount} @ ${order.price}`)
    if (result.trades.length > 0) {
      console.log(`   💰 Matched ${result.trades.length} trade(s)!`)
    }
    if (result.remainingOrder) {
      console.log(`   📝 Remaining: ${result.remainingOrder.amount} added to orderbook`)
    }
  } else {
    console.log(`\n📬 Received order from peer: ${order.side.toUpperCase()} ${order.amount} @ ${order.price}`)
    if (result.trades.length > 0) {
      console.log(`   💰 Matched ${result.trades.length} trade(s)!`)
    }
  }
})

node.onTrade((trade) => {
  console.log(`\n💸 Trade executed: ${trade.amount} @ ${trade.price}`)
})

// Start the node
node.start().catch(err => {
  console.error('Failed to start node:', err)
  process.exit(1)
})

// Setup readline interface for interactive input
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  prompt: '\n> '
})

console.log('\n📋 Commands:')
console.log('  buy <amount> <price>   - Submit a buy order')
console.log('  sell <amount> <price>  - Submit a sell order')
console.log('  book                   - Display current orderbook')
console.log('  help                   - Show this help')
console.log('  exit                   - Exit the client')
console.log('')

// Wait for node to be ready before showing prompt
setTimeout(() => {
  console.log('\n✨ Ready to accept commands!')
  rl.prompt()
}, 3000)

rl.on('line', (line) => {
  const input = line.trim()
  
  if (!input) {
    rl.prompt()
    return
  }
  
  const parts = input.split(/\s+/)
  const command = parts[0].toLowerCase()
  
  try {
    switch (command) {
      case 'buy':
      case 'sell': {
        if (parts.length !== 3) {
          console.log('❌ Usage: buy <amount> <price> or sell <amount> <price>')
          console.log('   Example: buy 10 100.5')
          break
        }
        
        const amount = parseFloat(parts[1])
        const price = parseFloat(parts[2])
        
        if (isNaN(amount) || isNaN(price) || amount <= 0 || price <= 0) {
          console.log('❌ Amount and price must be positive numbers')
          break
        }
        
        node.submitOrder(command, price, amount)
        break
      }
      
      case 'book': {
        console.log(node.orderbook.toString())
        break
      }
      
      case 'help': {
        console.log('\n📋 Commands:')
        console.log('  buy <amount> <price>   - Submit a buy order')
        console.log('  sell <amount> <price>  - Submit a sell order')
        console.log('  book                   - Display current orderbook')
        console.log('  help                   - Show this help')
        console.log('  exit                   - Exit the client')
        break
      }
      
      case 'exit':
      case 'quit': {
        console.log('\n👋 Shutting down...')
        node.stop()
        rl.close()
        process.exit(0)
      }
      
      default: {
        console.log(`❌ Unknown command: ${command}`)
        console.log('   Type "help" for available commands')
      }
    }
  } catch (err) {
    console.error('❌ Error:', err.message)
  }
  
  rl.prompt()
})

rl.on('close', () => {
  console.log('\n👋 Goodbye!')
  node.stop()
  process.exit(0)
})

// Handle process termination
process.on('SIGINT', () => {
  console.log('\n👋 Received SIGINT, shutting down...')
  node.stop()
  rl.close()
  process.exit(0)
})

process.on('SIGTERM', () => {
  console.log('\n👋 Received SIGTERM, shutting down...')
  node.stop()
  rl.close()
  process.exit(0)
})
