#!/usr/bin/env node
'use strict'

const { spawn } = require('child_process')
const path = require('path')

console.log('╔══════════════════════════════════════════════╗')
console.log('║  Multi-Node P2P Exchange Integration Test  ║')
console.log('╚══════════════════════════════════════════════╝\n')

// Start 3 nodes
const nodes = []
const nodeCount = 3

for (let i = 0; i < nodeCount; i++) {
  const node = spawn('node', ['client.js'], {
    cwd: __dirname,
    stdio: ['pipe', 'pipe', 'pipe']
  })
  
  node.stdout.on('data', (data) => {
    const lines = data.toString().trim().split('\n')
    lines.forEach(line => {
      if (line.trim()) {
        console.log(`[Node ${i+1}] ${line}`)
      }
    })
  })
  
  node.stderr.on('data', (data) => {
    console.error(`[Node ${i+1} ERROR] ${data}`)
  })
  
  node.on('close', (code) => {
    console.log(`[Node ${i+1}] Exited with code ${code}`)
  })
  
  nodes.push(node)
}

// Wait for nodes to start
setTimeout(() => {
  console.log('\n✅ All nodes started. Sending test orders...\n')
  
  // Test 1: Non-matching orders
  setTimeout(() => {
    console.log('Test 1: Non-matching orders')
    nodes[0].stdin.write('buy 10 99.0\n')
    nodes[1].stdin.write('sell 10 101.0\n')
  }, 1000)
  
  // Test 2: Full match 
  setTimeout(() => {
    console.log('\nTest 2: Full match')
    nodes[0].stdin.write('sell 5 100.0\n')
    nodes[1].stdin.write('buy 5 100.0\n')
  }, 3000)
  
  // Test 3: Partial match
  setTimeout(() => {
    console.log('\nTest 3: Partial match')
    nodes[1].stdin.write('sell 20 100.0\n')
    nodes[2].stdin.write('buy 10 100.0\n')
  }, 5000)
  
  // View orderbook
  setTimeout(() => {
    console.log('\nViewing orderbook on all nodes:')
    nodes.forEach((node, i) => {
      node.stdin.write('book\n')
    })
  }, 7000)
  
  // Cleanup
  setTimeout(() => {
    console.log('\n\n🛑 Shutting down all nodes...')
    nodes.forEach(node => {
      node.stdin.write('exit\n')
      node.kill()
    })
    
    setTimeout(() => {
      console.log('\n✅ Test complete!')
      process.exit(0)
    }, 1000)
  }, 9000)
  
}, 5000)

// Handle process termination
process.on('SIGINT', () => {
  console.log('\n\n🛑 Received SIGINT, cleaning up...')
  nodes.forEach(node => {
    try {
      node.kill()
    } catch (e) {}
  })
  process.exit(0)
})
