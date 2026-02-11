#!/usr/bin/env node
'use strict'

const ExchangeNode = require('./src/exchange-node')

console.log('╔═══════════════════════════════════════╗')
console.log('║  Multi-Node Sync Test                ║')
console.log('╚═══════════════════════════════════════╝\n')

const nodes = []

// Create 2 nodes
for (let i = 0; i < 2; i++) {
  const node = new ExchangeNode('http://127.0.0.1:30001')
  
  node.onOrder((order, result) => {
    const prefix = order.nodeId === node.nodeId ? '✅ SUBMITTED' : '📬 RECEIVED'
    console.log(`[Node ${i+1}] ${prefix}: ${order.side.toUpperCase()} ${order.amount} @ ${order.price}`)
  })
  
  node.onTrade((trade) => {
    console.log(`[Node ${i+1}] 💸 TRADE: ${trade.amount} @ ${trade.price}`)
  })
  
  nodes.push(node)
}

// Start all nodes
Promise.all(nodes.map(n => n.start())).then(() => {
  console.log('All nodes started!\n')
  
  setTimeout(() => {
    console.log('=== Test 1: Node 1 submits BUY order ===')
    nodes[0].submitOrder('buy', 100.0, 10)
    
    setTimeout(() => {
      console.log('\n=== Checking orderbooks on both nodes ===')
      console.log('[Node 1 Orderbook]')
      console.log(nodes[0].orderbook.toString())
      console.log('\n[Node 2 Orderbook]')
      console.log(nodes[1].orderbook.toString())
      
      setTimeout(() => {
        console.log('\n=== Test 2: Node 2 submits matching SELL order ===')
        nodes[1].submitOrder('sell', 100.0, 5)
        
        setTimeout(() => {
          console.log('\n=== Final orderbooks ===')
          console.log('[Node 1 Orderbook]')
          console.log(nodes[0].orderbook.toString())
          console.log('\n[Node 2 Orderbook]')
          console.log(nodes[1].orderbook.toString())
          
          console.log('\n✅ Test complete!')
          nodes.forEach(n => n.stop())
          process.exit(0)
        }, 2000)
      }, 2000)
    }, 2000)
  }, 5000) // Wait 5 seconds for DHT propagation
}).catch(err => {
  console.error('Error:', err)
  process.exit(1)
})
