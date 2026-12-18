package main

import (
	"bufio"
	"context"
	"fmt"
	"net"
	"net/http"
	"testing"
	"time"
)

// Use a single in-memory connection, without starting MongoDB or opening a port.
type pipeListener struct {
	net.Conn
	accepted bool
	closed   chan struct{}
}

func (l *pipeListener) Accept() (net.Conn, error) {
	if !l.accepted {
		l.accepted = true
		return l.Conn, nil
	}
	<-l.closed
	return nil, net.ErrClosed
}

func (l *pipeListener) Addr() net.Addr { return l.LocalAddr() }
func (l *pipeListener) Close() error {
	close(l.closed)
	return nil
}

func TestDesktopShutdownDrainsActiveRequest(t *testing.T) {
	shutdown, stop := context.WithCancel(context.Background())
	defer stop()
	client, conn := net.Pipe()
	defer client.Close()
	listener := &pipeListener{Conn: conn, closed: make(chan struct{})}
	started, finish := make(chan struct{}), make(chan struct{})
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		<-finish
		if r.Context().Err() != nil {
			t.Error("shutdown canceled a request in progress")
		}
		w.WriteHeader(http.StatusCreated)
	})}
	done := make(chan error, 1)
	go func() { done <- serve(shutdown, server, listener) }()

	deadline := time.Now().Add(5 * time.Second)
	client.SetDeadline(deadline)
	if _, err := fmt.Fprint(client, "POST /api/invoices HTTP/1.1\r\nHost: localhost\r\nContent-Length: 0\r\n\r\n"); err != nil {
		t.Fatal(err)
	}
	select {
	case <-started:
	case <-time.After(time.Until(deadline)):
		t.Fatal("request did not start")
	}
	stop()
	select {
	case <-listener.closed:
	case <-time.After(time.Until(deadline)):
		t.Fatal("shutdown did not close the listener")
	}
	select {
	case err := <-done:
		t.Fatalf("server exited before request completed: %v", err)
	default:
	}
	close(finish)
	response, err := http.ReadResponse(bufio.NewReader(client), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("unexpected status %d", response.StatusCode)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Until(deadline)):
		t.Fatal("server did not stop after the request completed")
	}
}
